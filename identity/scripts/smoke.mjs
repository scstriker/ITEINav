import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { createIdentity } from '../src/auth.ts'

const origin = 'http://localhost:8789'
const secret = randomBytes(48).toString('base64url')
const password = `A1${randomBytes(24).toString('base64url')}`
const mf = new Miniflare(convertV4MiniflareOptions({
  name: 'iteinav-identity',
  modules: [
    { type: 'ESModule', path: fileURLToPath(new URL('../dist/index.js', import.meta.url)) },
    ...readdirSync(new URL('../dist/', import.meta.url)).filter(file => file.endsWith('.css')).map(file => ({ type: 'Text', path: fileURLToPath(new URL('../dist/' + file, import.meta.url)) })),
  ],
  compatibilityDate: '2026-09-11', compatibilityFlags: ['nodejs_compat'],
  bindings: { AUTH_URL: origin, BETTER_AUTH_SECRET: secret },
  d1Databases: { AUTH_DB: 'identity-smoke' },
  assets: { directory: fileURLToPath(new URL('../public/', import.meta.url)), binding: 'ASSETS', run_worker_first: true, routerConfig: { has_user_worker: true } },
}))
const dispatch = async (input, init) => (await mf.getWorker()).fetch(input, init)
const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
async function redirectedTo(response) {
  // Miniflare's transport is a browser-style fetch, for which Better Auth returns a JSON redirect.
  if (response.status === 302) return new URL(response.headers.get('location'), origin)
  assert.equal(response.status, 200, await response.clone().text())
  const result = await response.json()
  assert.equal(result.redirect, true)
  return new URL(result.url, origin)
}
const send = (path, body, cookie = '') => dispatch(origin + '/api/auth' + path, {
  method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'cf-connecting-ip': '192.0.2.10' }, body: JSON.stringify(body),
})

try {
  const db = await mf.getD1Database('AUTH_DB')
  const directory = new URL('../migrations/', import.meta.url)
  for (const name of readdirSync(directory).filter(file => file.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(name, directory), 'utf8')
    for (const statement of sql.replace(/^--.*$/gm, '').split(';').map(value => value.trim()).filter(Boolean)) await db.prepare(statement).run()
  }
  const provision = createIdentity({ database: db, baseURL: origin, secret })
  const { user } = await provision.api.createUser({ body: { name: 'Smoke administrator', email: 'smoke@example.com', password, role: 'admin', data: { username: 'smokeadmin', emailVerified: true } } })
  const discovery = await dispatch(origin + '/api/auth/.well-known/openid-configuration')
  assert.equal(discovery.status, 200, await discovery.clone().text())
  const metadata = await discovery.json()
  const page = await dispatch(origin + '/sign-in')
  assert.equal(page.status, 200)
  assert.match(await page.text(), /统一登录/)
  assert.equal(page.headers.get('cache-control'), 'no-store')
  const login = await send('/sign-in/username', { username: 'smokeadmin', password })
  assert.equal(login.status, 200, await login.clone().text())
  const cookie = cookies(login)
  const client = await provision.api.adminCreateOAuthClient({ headers: new Headers({ cookie }), body: {
    client_name: 'Cloudflare smoke', redirect_uris: ['https://web.example.com/callback'],
    skip_consent: true, token_endpoint_auth_method: 'client_secret_basic',
    require_pkce: false,
    scope: 'openid profile email', grant_types: ['authorization_code'], response_types: ['code'],
  } })
  const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: 'https://web.example.com/callback', response_type: 'code', scope: 'openid profile email', state: 'smoke-state', nonce: 'smoke-nonce' })
  // Cloudflare's confidential OIDC connector may omit PKCE. Verify that flow explicitly.
  const authorize = await dispatch(metadata.authorization_endpoint + '?' + query, { headers: { cookie, accept: 'text/html', 'sec-fetch-mode': 'navigate', 'cf-connecting-ip': '192.0.2.10' } })
  const callback = await redirectedTo(authorize)
  assert.ok(callback.searchParams.get('code'), 'Authorization must return a code')
  assert.equal(callback.searchParams.get('state'), 'smoke-state')
  const token = await dispatch(metadata.token_endpoint, {
    method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(client.client_id + ':' + client.client_secret).toString('base64') },
    body: new URLSearchParams({ grant_type: 'authorization_code', code: callback.searchParams.get('code'), redirect_uri: 'https://web.example.com/callback' }).toString(),
  })
  assert.equal(token.status, 200, await token.clone().text())
  const tokens = await token.json()
  const jwks = await (await dispatch(metadata.jwks_uri)).json()
  const verified = await jwtVerify(tokens.id_token, createLocalJWKSet(jwks), { issuer: metadata.issuer, audience: client.client_id, algorithms: ['ES256'] })
  assert.equal(verified.payload.sub, user.id)
  assert.equal(verified.payload.email, 'smoke@example.com')
  assert.equal(verified.payload.nonce, 'smoke-nonce')
  // Start without a session, then submit the provider-signed query exactly as the login page does.
  const initial = await dispatch(metadata.authorization_endpoint + '?' + query, { headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'cf-connecting-ip': '192.0.2.10' } })
  const loginLocation = await redirectedTo(initial)
  assert.equal(loginLocation.pathname, '/sign-in')
  const resumed = await send('/sign-in/username', { username: 'smokeadmin', password, oauth_query: loginLocation.search.slice(1) })
  assert.equal(resumed.status, 200, await resumed.clone().text())
  const resumedBody = await resumed.json()
  assert.equal(resumedBody.redirect, true)
  assert.equal(new URL(resumedBody.url).origin, 'https://web.example.com')
  console.log('PASS: Workers + D1 migration, login page, username login, ES256 OIDC, confidential client, signed login continuation, no-store')
} finally { await mf.dispose() }
