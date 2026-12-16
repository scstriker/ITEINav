import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createIdentity } from '../src/auth.ts'

export async function createBootstrap(config) {
  const origin = new URL(config.authURL)
  if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/') throw new Error('authURL must be an HTTPS origin')
  if (config.authMode !== undefined && !['access', 'session'].includes(config.authMode)) throw new Error('Invalid authMode')
  if (config.authMode !== 'session' && !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(config.teamDomain)) throw new Error('Invalid Access team domain')
  if (!/^[a-zA-Z0-9_]{3,30}$/.test(config.username) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(config.email)) throw new Error('Invalid administrator username or email')
  const secret = randomBytes(48).toString('base64url')
  const password = `A1${randomBytes(24).toString('base64url')}`
  const database = new DatabaseSync(':memory:')
  try {
    database.exec(readFileSync(new URL('../migrations/0001_identity.sql', import.meta.url), 'utf8'))
    const auth = createIdentity({ database, baseURL: origin.origin, secret })
    await auth.api.createUser({ body: { name: 'Administrator', email: config.email, password, role: 'admin', data: { username: config.username, emailVerified: true } } })
    const login = await auth.handler(new Request(origin.origin + '/api/auth/sign-in/username', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: origin.origin, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify({ username: config.username, password }),
    }))
    if (login.status !== 200) throw new Error('Bootstrap administrator login failed')
    const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
    const client = config.authMode === 'session' ? null : await auth.api.adminCreateOAuthClient({ headers: new Headers({ cookie }), body: {
      client_name: 'Cloudflare Access', redirect_uris: [`https://${config.teamDomain}/cdn-cgi/access/callback`],
      skip_consent: true, token_endpoint_auth_method: 'client_secret_basic', require_pkce: false,
      scope: 'openid profile email', grant_types: ['authorization_code'], response_types: ['code'],
    } })
    const quote = value => value === null ? 'NULL' : typeof value === 'number' ? String(value) : "'" + String(value).replaceAll("'", "''") + "'"
    const inserts = []
    for (const table of ['user', 'account', 'oauthClient']) {
      for (const row of database.prepare(`SELECT * FROM "${table}"`).all()) {
        inserts.push(`INSERT INTO "${table}" (${Object.keys(row).map(key => `"${key}"`).join(',')}) VALUES (${Object.values(row).map(quote).join(',')});`)
      }
    }
    return {
      sql: '-- First installation only; no sessions or plaintext passwords.\n' + inserts.join('\n') + '\n',
      credentials: { AUTH_URL: origin.origin, BETTER_AUTH_SECRET: secret, administrator: { username: config.username, password },
        ...(client ? { oidc: { client_id: client.client_id, client_secret: client.client_secret, redirect_uri: client.redirect_uris[0] } } : {}) },
    }
  } finally { database.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = process.argv[2]
  if (!input?.endsWith('.local.json')) throw new Error('Usage: npm run bootstrap -- bootstrap-input.local.json')
  const sqlPath = new URL('../bootstrap.local.sql', import.meta.url)
  const credentialsPath = new URL('../bootstrap.local.json', import.meta.url)
  if (existsSync(sqlPath) || existsSync(credentialsPath)) throw new Error('Bootstrap output already exists; refusing to replace credentials')
  const bundle = await createBootstrap(JSON.parse(readFileSync(input, 'utf8')))
  writeFileSync(sqlPath, bundle.sql, { flag: 'wx', mode: 0o600 })
  writeFileSync(credentialsPath, JSON.stringify(bundle.credentials, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
  console.log('Prepared local files only:', fileURLToPath(sqlPath), fileURLToPath(credentialsPath))
}
