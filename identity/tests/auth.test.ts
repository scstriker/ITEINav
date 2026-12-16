import { afterEach, expect, test } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { getMigrations } from 'better-auth/db/migration'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { createIdentity, identityConfig } from '../src/auth'

const databases: DatabaseSync[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })

async function fixture() {
  const database = new DatabaseSync(':memory:')
  databases.push(database)
  const options = {
    database, baseURL: 'http://localhost:8789',
    secret: 'test-only-identity-secret-with-at-least-32-characters',
  }
  const migrations = await getMigrations(identityConfig(options))
  await migrations.runMigrations()
  return createIdentity(options)
}

test('AC-001: anonymous users cannot register an account', async () => {
  const auth = await fixture()
  const response = await auth.handler(new Request('http://localhost:8789/api/auth/sign-up/email', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'http://localhost:8789' },
    body: JSON.stringify({ name: 'Member', email: 'member@example.com', username: 'member', password: 'Test-Password-123!' }),
  }))
  expect(response.status).toBe(400)
  expect(await response.json()).toMatchObject({ code: 'EMAIL_PASSWORD_SIGN_UP_DISABLED' })
})

test('AC-001: an administrator creates a member who signs in by username', async () => {
  const auth = await fixture()
  await auth.api.createUser({ body: {
    name: 'Administrator', email: 'admin@example.com', password: 'Test-Admin-Password-123!',
    role: 'admin', data: { username: 'administrator' },
  } })
  const adminLogin = await post(auth, '/sign-in/username', { username: 'administrator', password: 'Test-Admin-Password-123!' })
  expect(adminLogin.status).toBe(200)
  const adminCookie = cookie(adminLogin)
  const body = { name: 'Member', email: 'member@example.com', role: 'user', data: { username: 'member' } }
  const weak = await post(auth, '/admin/create-user', { ...body, password: 'lettersOnly' }, adminCookie)
  expect(weak.status).toBe(400)
  expect(await weak.json()).toMatchObject({ code: 'INVALID_PASSWORD' })
  const created = await post(auth, '/admin/create-user', { ...body, password: 'Member12' }, adminCookie)
  expect(created.status).toBe(200)
  const login = await post(auth, '/sign-in/username', { username: 'member', password: 'Member12' })
  expect(login.status).toBe(200)
  expect(await login.json()).toMatchObject({ user: { username: 'member', role: 'user' } })
  const denied = await post(auth, '/admin/create-user', { name: 'Intruder', email: 'other@example.com', role: 'admin' }, cookie(login))
  expect(denied.status).toBe(403)
})

function post(auth: ReturnType<typeof createIdentity>, path: string, body: unknown, session = '') {
  return auth.handler(new Request('http://localhost:8789/api/auth' + path, {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:8789', cookie: session, 'cf-connecting-ip': '192.0.2.1' },
    body: JSON.stringify(body),
  }))
}

function cookie(response: Response) {
  return response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
}

test('AC-002: banning a member rejects new logins and revokes the existing session', async () => {
  const auth = await fixture()
  await auth.api.createUser({ body: { name: 'Administrator', email: 'admin@example.com', password: 'Test-Admin-Password-123!', role: 'admin', data: { username: 'administrator' } } })
  const { user } = await auth.api.createUser({ body: { name: 'Member', email: 'member@example.com', password: 'Test-Member-Password-123!', data: { username: 'member' } } })
  const administrator = await post(auth, '/sign-in/username', { username: 'administrator', password: 'Test-Admin-Password-123!' })
  const member = await post(auth, '/sign-in/username', { username: 'member', password: 'Test-Member-Password-123!' })
  const sessionRequest = () => new Request('http://localhost:8789/api/auth/get-session', { headers: { cookie: cookie(member) } })
  expect((await (await auth.handler(sessionRequest())).json()).user.id).toBe(user.id)
  const banned = await post(auth, '/admin/ban-user', { userId: user.id, banReason: 'Account disabled by administrator' }, cookie(administrator))
  expect(banned.status).toBe(200)
  expect(await (await auth.handler(sessionRequest())).json()).toBeNull()
  expect((await post(auth, '/sign-in/username', { username: 'member', password: 'Test-Member-Password-123!' })).status).toBe(403)
})

test('AC-017: repeated failed username logins are rate limited', async () => {
  const auth = await fixture()
  let response: Response
  for (let attempt = 0; attempt < 6; attempt++) {
    response = await post(auth, '/sign-in/username', { username: 'missing', password: 'Wrong-Password-123!' })
  }
  expect(response!.status).toBe(429)
})

test('AC-001: only admins can reset passwords or promote a member', async () => {
  const auth = await fixture()
  await auth.api.createUser({ body: { name: 'Administrator', email: 'admin@example.com', password: 'Test-Admin-Password-123!', role: 'admin', data: { username: 'administrator' } } })
  const { user } = await auth.api.createUser({ body: { name: 'Member', email: 'member@example.com', password: 'Test-Member-Password-123!', data: { username: 'member' } } })
  const administrator = await post(auth, '/sign-in/username', { username: 'administrator', password: 'Test-Admin-Password-123!' })
  const member = await post(auth, '/sign-in/username', { username: 'member', password: 'Test-Member-Password-123!' })
  expect((await post(auth, '/admin/set-role', { userId: user.id, role: 'admin' }, cookie(member))).status).toBe(403)
  const body = { userId: user.id, newPassword: 'Renew456' }
  expect((await post(auth, '/admin/set-user-password', body, cookie(member))).status).toBe(403)
  const weak = await post(auth, '/admin/set-user-password', { ...body, newPassword: '12345678' }, cookie(administrator))
  expect(weak.status).toBe(400)
  expect(await weak.json()).toMatchObject({ code: 'INVALID_PASSWORD' })
  expect((await post(auth, '/admin/set-user-password', body, cookie(administrator))).status).toBe(200)
  expect((await post(auth, '/sign-in/username', { username: 'member', password: 'Test-Member-Password-123!' })).status).toBe(401)
  expect((await post(auth, '/sign-in/username', { username: 'member', password: body.newPassword })).status).toBe(200)
})

test('AC-003: OIDC code flow signs an ES256 identity and reuses the session for a second app', async () => {
  const auth = await fixture()
  await auth.api.createUser({ body: {
    name: 'Administrator', email: 'admin@example.com', password: 'Test-Admin-Password-123!',
    role: 'admin', data: { username: 'administrator' },
  } })
  const administrator = await post(auth, '/sign-in/username', { username: 'administrator', password: 'Test-Admin-Password-123!' })
  const { user } = await auth.api.createUser({ body: {
    name: 'Member', email: 'member@example.com', password: 'Test-Member-Password-123!',
    data: { username: 'member', emailVerified: true },
  } })
  const login = await post(auth, '/sign-in/username', { username: 'member', password: 'Test-Member-Password-123!' })
  expect(login.status).toBe(200)
  const session = cookie(login)
  const discovery = await auth.handler(new Request('http://localhost:8789/api/auth/.well-known/openid-configuration'))
  expect(discovery.status).toBe(200)
  const metadata = await discovery.json()
  for (const app of ['web', 'agent']) {
    const callback = `https://${app}.example.com/callback`
    const client = await auth.api.adminCreateOAuthClient({ headers: new Headers({ cookie: cookie(administrator) }), body: {
      client_name: app, redirect_uris: [callback], skip_consent: true,
      token_endpoint_auth_method: 'client_secret_basic', scope: 'openid profile email',
      grant_types: ['authorization_code'], response_types: ['code'],
    } })
    const verifier = 'test-pkce-verifier-at-least-forty-three-characters-long'
    const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url')
    const query = new URLSearchParams({
      client_id: client.client_id, redirect_uri: callback, response_type: 'code',
      scope: 'openid profile email', state: `state-${app}`, nonce: `nonce-${app}`,
      code_challenge: challenge, code_challenge_method: 'S256',
    })
    const authorize = await auth.handler(new Request(`${metadata.authorization_endpoint}?${query}`, { headers: { cookie: session } }))
    expect(authorize.status).toBe(302)
    const location = new URL(authorize.headers.get('location')!)
    expect(location.origin + location.pathname).toBe(callback)
    expect(location.searchParams.get('state')).toBe(`state-${app}`)
    const tokenRequest = () => new Request(metadata.token_endpoint, {
      method: 'POST', headers: {
        'content-type': 'application/x-www-form-urlencoded',
        authorization: 'Basic ' + Buffer.from(`${client.client_id}:${client.client_secret}`).toString('base64'),
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: location.searchParams.get('code')!, redirect_uri: callback, code_verifier: verifier }),
    })
    const token = await auth.handler(tokenRequest())
    expect(token.status).toBe(200)
    const tokens = await token.json()
    const jwks = await (await auth.handler(new Request(metadata.jwks_uri))).json()
    const verified = await jwtVerify(tokens.id_token, createLocalJWKSet(jwks), {
      algorithms: ['ES256'], issuer: metadata.issuer, audience: client.client_id,
    })
    expect(verified.payload).toMatchObject({ sub: user.id, email: 'member@example.com', nonce: `nonce-${app}` })
    expect((await auth.handler(tokenRequest())).status).toBe(400)
  }
})
