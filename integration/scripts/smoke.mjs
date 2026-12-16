import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { createIdentity } from '../../identity/src/auth.ts'
import WebSocket from 'ws'

const path = relative => fileURLToPath(new URL(relative, import.meta.url))
const modules = directory => [
  { type: 'ESModule', path: path(directory + 'index.js') },
  ...readdirSync(path(directory)).filter(file => /\.(css|html|txt)$/.test(file)).map(file => ({ type: 'Text', path: path(directory + file) })),
]
const assets = directory => ({ directory: path(directory), binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } })
const origin = 'http://localhost:8789'
const secret = randomBytes(48).toString('base64url')
const password = `A1${randomBytes(24).toString('base64url')}`
const pair = await generateKeyPair('RS256')
const publicKey = { ...await exportJWK(pair.publicKey), kid: 'local-access-fixture', alg: 'RS256' }
const mf = new Miniflare(convertV4MiniflareOptions({ workers: [
  { name: 'test-ingress', modules: true, compatibilityDate: '2026-09-11',
    script: `export default { fetch(request, env) { const target = new URL(request.url); target.protocol = 'https:'; target.host = 'agent.example.com'; target.port = ''; return env.AGENT.fetch(new Request(target, request)); } }`,
    serviceBindings: { AGENT: 'agent' } },
  { name: 'iteinav-identity', modules: modules('../../identity/dist/'), modulesRoot: path('../../identity/dist/'), compatibilityDate: '2026-09-11', compatibilityFlags: ['nodejs_compat'],
    bindings: { AUTH_URL: origin, BETTER_AUTH_SECRET: secret }, d1Databases: { AUTH_DB: 'identity-demo-smoke' }, assets: assets('../../identity/public/') },
  ...['web', 'agent'].map(kind => ({
    name: kind, modules: modules('../dist/'), modulesRoot: path('../dist/'), compatibilityDate: '2026-09-11', compatibilityFlags: [],
    bindings: { APP_KIND: kind, PUBLIC_ORIGIN: `https://${kind}.example.com`, ACCESS_TEAM_DOMAIN: 'test-team.cloudflareaccess.com', ACCESS_AUD: `${kind}-audience` },
    serviceBindings: { IDENTITY: { name: 'iteinav-identity', entrypoint: 'IdentityDirectory' } },
    // Only the external Access JWKS endpoint is simulated. Worker code, D1 and RPC are real.
    outboundService: request => {
      if (request.url === 'https://test-team.cloudflareaccess.com/cdn-cgi/access/certs') return Response.json({ keys: [publicKey] })
      console.error('Unexpected external request:', new URL(request.url).origin, new URL(request.url).pathname)
      return new Response('Unexpected external request', { status: 502 })
    },
  })),
] }))
const token = async kind => new SignJWT({ email: 'member@example.com', type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: publicKey.kid })
  .setSubject('access-user').setIssuer('https://test-team.cloudflareaccess.com').setAudience(`${kind}-audience`).setIssuedAt().setExpirationTime('5m').sign(pair.privateKey)
const sockets = []
let reader
try {
  const db = await mf.getD1Database('AUTH_DB', 'iteinav-identity')
  const directory = new URL('../../identity/migrations/', import.meta.url)
  for (const name of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(name, directory), 'utf8')
    for (const statement of sql.replace(/^--.*$/gm, '').split(';').map(value => value.trim()).filter(Boolean)) await db.prepare(statement).run()
  }
  const auth = createIdentity({ database: db, baseURL: origin, secret })
  await auth.api.createUser({ body: { name: 'Administrator', email: 'admin@example.com', password, role: 'admin', data: { username: 'administrator' } } })
  const { user } = await auth.api.createUser({ body: { name: 'Member', email: 'member@example.com', password, data: { username: 'member', emailVerified: true } } })
  const identity = await mf.getWorker('iteinav-identity')
  const adminLogin = await identity.fetch(origin + '/api/auth/sign-in/username', {
    method: 'POST', headers: { 'content-type': 'application/json', origin, 'cf-connecting-ip': '192.0.2.20' }, body: JSON.stringify({ username: 'administrator', password }),
  })
  assert.equal(adminLogin.status, 200)
  const cookie = adminLogin.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const workers = {}
  const headers = {}
  for (const kind of ['web', 'agent']) {
    workers[kind] = await mf.getWorker(kind)
    headers[kind] = { 'cf-access-jwt-assertion': await token(kind) }
    assert.equal((await workers[kind].fetch(`https://${kind}.example.com/`)).status, 401)
    const me = await workers[kind].fetch(`https://${kind}.example.com/api/me`, { headers: headers[kind] })
    assert.equal(me.status, 200, await me.clone().text())
    assert.equal(me.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await me.json(), { id: user.id, username: 'member', role: 'user', app: kind })
    const page = await workers[kind].fetch(`https://${kind}.example.com/`, { headers: headers[kind] })
    assert.equal(page.status, 200, await page.clone().text())
    assert.match(await page.text(), /ITEINav/)
  }
  assert.equal((await workers.agent.fetch('https://agent.example.com/api/me', { headers: headers.web })).status, 401)
  const stream = await workers.agent.fetch('https://agent.example.com/events', { headers: headers.agent })
  assert.equal(stream.status, 200)
  reader = stream.body.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /event: message/)
  const socketURL = new URL('/socket', await mf.ready)
  socketURL.protocol = 'ws:'
  const socket = new WebSocket(socketURL, { headers: headers.agent, origin: 'https://agent.example.com' })
  sockets.push(socket)
  await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject) })
  const message = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('WebSocket reply timeout')), 5000)
    socket.once('message', data => { clearTimeout(timeout); resolve(JSON.parse(data.toString())) })
  })
  socket.send('hello')
  assert.deepEqual(await message, { text: '测试回复：hello' })
  const closed = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Disabled account socket remained open')), 5000)
    socket.once('close', code => { clearTimeout(timeout); resolve(code) })
  })
  const ban = await identity.fetch(origin + '/api/auth/admin/ban-user', {
    method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'cf-connecting-ip': '192.0.2.20' }, body: JSON.stringify({ userId: user.id }),
  })
  assert.equal(ban.status, 200, await ban.clone().text())
  for (const kind of ['web', 'agent']) assert.equal((await workers[kind].fetch(`https://${kind}.example.com/api/me`, { headers: headers[kind] })).status, 403)
  let revoked = false
  for (let count = 0; count < 5; count++) {
    const item = await reader.read()
    if (item.done) break
    if (new TextDecoder().decode(item.value).includes('event: revoked')) { revoked = true; break }
  }
  assert.equal(revoked, true, 'SSE must report account revocation')
  await reader.cancel()
  assert.equal(await closed, 1008)
  console.log('PASS: two Workers, real D1/RPC, protected assets, per-app JWT audience, SSE, WebSocket, HTTP + open connection revocation')
  console.log('LIMIT: Access signing/JWKS is a local fixture; real Access, Tunnel and network checks are not covered')
} finally {
  await reader?.cancel().catch(() => {})
  for (const socket of sockets) socket.close()
  await mf.dispose()
}
