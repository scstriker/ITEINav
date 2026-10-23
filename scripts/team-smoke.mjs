import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { createIdentity } from '../identity/src/auth.ts'

const path = relative => fileURLToPath(new URL(relative, import.meta.url))
// Miniflare's local service proxy only permits local Origin headers for mutation requests.
const origin = 'http://localhost:8790'
const authOrigin = 'http://localhost:8789'
const pair = await generateKeyPair('RS256')
const key = { ...await exportJWK(pair.publicKey), kid: 'local-access', alg: 'RS256' }
const secret = randomBytes(48).toString('base64url')
const password = randomBytes(24).toString('base64url')
const identityDir = path('../identity/dist/')
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [
  { name: 'navigation', modules: true, scriptPath: path('../.wrangler/team-build/index.js'), compatibilityDate: '2026-09-11', compatibilityFlags: ['nodejs_compat'],
    bindings: { PUBLIC_ORIGIN: origin, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'nav-aud' }, d1Databases: { DB: 'team-smoke' },
    serviceBindings: { IDENTITY: { name: 'identity', entrypoint: 'IdentityDirectory' } },
    outboundService: request => request.url === 'https://test.cloudflareaccess.com/cdn-cgi/access/certs' ? Response.json({ keys: [key] }) : new Response('Unexpected request', { status: 502 }) },
  { name: 'identity', modulesRoot: identityDir, modules: [{ type: 'ESModule', path: identityDir + 'index.js' },
    ...readdirSync(identityDir).filter(file => file.endsWith('.css')).map(file => ({ type: 'Text', path: identityDir + file }))],
    compatibilityDate: '2026-09-11', compatibilityFlags: ['nodejs_compat'], bindings: { AUTH_URL: authOrigin, BETTER_AUTH_SECRET: secret },
    d1Databases: { AUTH_DB: 'team-identity-smoke' }, assets: { directory: path('../identity/public/'), binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } } },
] }))
try {
  const db = await mf.getD1Database('DB', 'navigation')
  const upstream = new DatabaseSync(':memory:')
  try {
    upstream.exec(readFileSync(path('../schema.sql'), 'utf8'))
    for (const { sql } of upstream.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END").all()) await db.prepare(sql).run()
  } finally { upstream.close() }
  for (const sql of readFileSync(path('../migrations/0001_team.sql'), 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await db.prepare(sql).run()
  const authDB = await mf.getD1Database('AUTH_DB', 'identity')
  for (const sql of readFileSync(path('../identity/migrations/0001_identity.sql'), 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await authDB.prepare(sql).run()
  const auth = createIdentity({ database: authDB, baseURL: authOrigin, secret })
  await auth.api.createUser({ body: { name: 'Administrator', email: 'admin@example.com', password, role: 'admin', data: { username: 'administrator' } } })
  const { user } = await auth.api.createUser({ body: { name: 'Member', email: 'member@example.com', password, data: { username: 'member' } } })
  const worker = await mf.getWorker('navigation')
  const jwt = email => new SignJWT({ email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: key.kid }).setSubject(email)
    .setIssuer('https://test.cloudflareaccess.com').setAudience('nav-aud').setIssuedAt().setExpirationTime('5m').sign(pair.privateKey)
  const admin = await jwt('admin@example.com')
  const member = await jwt('member@example.com')
  async function request(pathname, method = 'GET', body, token = admin) {
    return worker.fetch(origin + pathname, { method, headers: { origin, 'content-type': 'application/json', 'cf-access-jwt-assertion': token }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  }
  async function data(response) { assert.equal(response.status, 200, await response.clone().text()); return (await response.json()).data }
  assert.equal((await worker.fetch(origin + '/api/apps')).status, 401)
  assert.equal((await request('/api/admin/catalog', 'GET', undefined, member)).status, 403)
  const category = await data(await request('/api/admin/categories', 'POST', { expected_version: 0, category: { title: '团队工具' } }))
  const input = { title: 'Agent', category_id: category.id, url: 'https://agent.example.com', source_url: 'http://192.168.1.2:3000', network_type: 'internal' }
  const created = await data(await request('/api/admin/apps', 'POST', { expected_version: category.version, app: input }))
  const edits = await Promise.all(['第一位管理员', '第二位管理员'].map(title => request(`/api/admin/apps/${created.id}`, 'PUT', { expected_version: created.version, app: { ...input, title } })))
  assert.deepEqual(edits.map(r => r.status).sort(), [200, 409])
  const visible = await data(await request('/api/apps', 'GET', undefined, member))
  assert.equal(visible.apps.length, 1)
  assert.doesNotMatch(JSON.stringify(visible), /source_url|192\.168|deployment_notes|allowed_user_ids/)
  const backup = await data(await request('/api/admin/export'))
  assert.equal((await request('/api/admin/import', 'POST', { expected_version: backup.version, document: { ...backup, apps: [{ ...backup.apps[0], url: 'javascript:bad' }] } })).status, 422)
  assert.deepEqual(await data(await request('/api/admin/export')), backup)
  await data(await request('/api/admin/import', 'POST', { expected_version: backup.version, document: backup }))
  assert.deepEqual((await data(await request('/api/admin/export'))).apps, backup.apps)
  const identity = await mf.getWorker('identity')
  const login = await identity.fetch(authOrigin + '/api/auth/sign-in/username', { method: 'POST', headers: { origin: authOrigin, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' }, body: JSON.stringify({ username: 'administrator', password }) })
  assert.equal(login.status, 200)
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const ban = await identity.fetch(authOrigin + '/api/auth/admin/ban-user', { method: 'POST', headers: { origin: authOrigin, cookie, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' }, body: JSON.stringify({ userId: user.id }) })
  assert.equal(ban.status, 200)
  assert.equal((await request('/api/apps', 'GET', undefined, member)).status, 403)
  console.log('PASS: real local Workers/D1/RPC, catalog CRUD, concurrent conflict, import/export, source filtering and disabled-account rejection. Access JWKS remains a local fixture.')
} finally { await mf.dispose() }
