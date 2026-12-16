import { readFileSync, readdirSync, mkdtempSync, cpSync, rmSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { createIdentity } from '../identity/src/auth.ts'


export async function createTeamRuntime(origin = 'http://localhost:8790', authOrigin = 'http://localhost:8789', options = {}) {
if (options.session) authOrigin = origin
const path = relative => fileURLToPath(new URL(relative, import.meta.url))
// Miniflare's local service proxy only permits local Origin headers for mutation requests.
const pair = await generateKeyPair('RS256')
const key = { ...await exportJWK(pair.publicKey), kid: 'local-access', alg: 'RS256' }
const secret = options.secret ?? randomBytes(48).toString('base64url')
const password = `A1${randomBytes(24).toString('base64url')}`
const identityDir = path('../identity/dist/')
// Miniflare 5 currently names every assets disk service `assets:storage`.
// Share a temporary union directory to avoid cross-worker disk collisions; both bindings remain real assets services.
const assetRoot = resolve(path('../.wrangler/'))
const assetDir = mkdtempSync(resolve(assetRoot, 'team-assets-'))
cpSync(path('../dist-team/'), assetDir, { recursive: true })
cpSync(path('../identity/public/'), assetDir, { recursive: true })
const runtimeOptions = { workers: [
  { name: 'navigation', modules: true, scriptPath: path('../.wrangler/team-build/index.js'), compatibilityDate: '2026-09-11', compatibilityFlags: ['nodejs_compat'],
    bindings: { PUBLIC_ORIGIN: origin, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'nav-aud', AUTH_URL: authOrigin, ...(options.session ? { AUTH_MODE: 'session' } : {}), ...(options.d1Icons ? { ICON_STORAGE: 'd1' } : {}) }, d1Databases: { DB: 'team-smoke' }, r2Buckets: options.d1Icons ? {} : { ICONS: 'team-icons' },
    assets: { directory: assetDir, binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } },
    serviceBindings: { IDENTITY: { name: 'identity', entrypoint: 'IdentityDirectory' }, ...(options.session ? { AUTH_SERVICE: 'identity' } : {}) },
    outboundService: request => request.url === 'https://test.cloudflareaccess.com/cdn-cgi/access/certs' ? Response.json({ keys: [key] }) : new Response('Unexpected request', { status: 502 }) },
  { name: 'identity', modulesRoot: identityDir, modules: [{ type: 'ESModule', path: identityDir + 'index.js' },
    ...readdirSync(identityDir).filter(file => file.endsWith('.css')).map(file => ({ type: 'Text', path: identityDir + file }))],
    compatibilityDate: '2026-09-11', compatibilityFlags: ['nodejs_compat'], bindings: { AUTH_URL: authOrigin, NAV_URL: origin, BETTER_AUTH_SECRET: secret, ...(options.session ? { AUTH_MODE: 'session' } : {}), ...options.identityBindings },
    outboundService: options.identityOutbound,
    d1Databases: { AUTH_DB: 'team-identity-smoke' }, assets: { directory: assetDir, binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } } },
] }
const mf = new Miniflare(convertV4MiniflareOptions(runtimeOptions))
  const dispose = async () => {
    await mf.dispose()
    const child = relative(assetRoot, assetDir)
    if (!child.startsWith('team-assets-') || child.includes('..')) throw new Error('Unsafe temporary assets path')
    rmSync(assetDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
try {
  let user
  if (options.initialize !== false) {
  const db = await mf.getD1Database('DB', 'navigation')
  const upstream = new DatabaseSync(':memory:')
  try {
    upstream.exec(readFileSync(path('../schema.sql'), 'utf8'))
    for (const { sql } of upstream.prepare("SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END").all()) await db.prepare(sql).run()
  } finally { upstream.close() }
  for (const file of readdirSync(path('../migrations/')).filter(file => file.endsWith('.sql')).sort()) {
    for (const sql of readFileSync(path('../migrations/') + file, 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await db.prepare(sql).run()
  }
  const authDB = await mf.getD1Database('AUTH_DB', 'identity')
  for (const name of readdirSync(path('../identity/migrations/')).filter(file => file.endsWith('.sql')).sort()) {
    for (const sql of readFileSync(path('../identity/migrations/') + name, 'utf8').replace(/^--.*$/gm, '').split(';').map(s => s.trim()).filter(Boolean)) await authDB.prepare(sql).run()
  }
  const auth = createIdentity({ database: authDB, baseURL: authOrigin, secret })
  await auth.api.createUser({ body: { name: 'Administrator', email: 'admin@example.com', password, role: 'admin', data: { username: 'administrator' } } })
  user = (await auth.api.createUser({ body: { name: 'Member', email: 'member@example.com', password, data: { username: 'member' } } })).user
  }
  let worker = await mf.getWorker('navigation')
  let identity = await mf.getWorker('identity')
  const replaceNavigation = async (scriptPath = path('../.wrangler/team-build/index.js')) => {
    runtimeOptions.workers[0].scriptPath = scriptPath
    await mf.setOptions(convertV4MiniflareOptions(runtimeOptions))
    worker = await mf.getWorker('navigation')
    identity = await mf.getWorker('identity')
  }
  const jwt = email => new SignJWT({ email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: key.kid }).setSubject(email)
    .setIssuer('https://test.cloudflareaccess.com').setAudience('nav-aud').setIssuedAt().setExpirationTime('5m').sign(pair.privateKey)
  return { mf, get worker() { return worker }, get identity() { return identity }, jwt, user, password, secret, origin, authOrigin, replaceNavigation, dispose }
} catch (error) { await dispose(); throw error }
}
