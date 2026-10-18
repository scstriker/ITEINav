import { expect, test } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'
import { createBootstrap } from '../scripts/bootstrap.mjs'
import { createIdentity } from '../src/auth'

test('first-installation SQL restores a working admin and confidential OIDC client without a bootstrap HTTP route', async () => {
  const bundle = await createBootstrap({ authURL: 'https://auth.example.com', teamDomain: 'test-team.cloudflareaccess.com', username: 'administrator', email: 'admin@example.com' })
  const database = new DatabaseSync(':memory:')
  try {
    database.exec(readFileSync(new URL('../migrations/0001_identity.sql', import.meta.url), 'utf8'))
    database.exec(bundle.sql)
    const credentials = bundle.credentials
    const auth = createIdentity({ database, baseURL: credentials.AUTH_URL, secret: credentials.BETTER_AUTH_SECRET })
    const login = await auth.handler(new Request(credentials.AUTH_URL + '/api/auth/sign-in/username', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: credentials.AUTH_URL, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify(credentials.administrator),
    }))
    expect(login.status).toBe(200)
    expect((await login.json()).user.role).toBe('admin')
    const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const query = new URLSearchParams({ client_id: credentials.oidc.client_id, redirect_uri: credentials.oidc.redirect_uri, response_type: 'code', scope: 'openid email', state: 'bootstrap-state', nonce: 'bootstrap-nonce' })
    const authorization = await auth.handler(new Request(credentials.AUTH_URL + '/api/auth/oauth2/authorize?' + query, { headers: { cookie } }))
    expect(authorization.status).toBe(302)
    const code = new URL(authorization.headers.get('location')!).searchParams.get('code')!
    const token = await auth.handler(new Request(credentials.AUTH_URL + '/api/auth/oauth2/token', {
      method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: 'Basic ' + Buffer.from(credentials.oidc.client_id + ':' + credentials.oidc.client_secret).toString('base64') },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: credentials.oidc.redirect_uri }),
    }))
    expect(token.status).toBe(200)
    expect((await token.json()).id_token).toBeTruthy()
    expect(bundle.sql).not.toContain(credentials.administrator.password)
  } finally { database.close() }
})
