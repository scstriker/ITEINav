// Destructive recovery is exercised only against disposable local runtimes.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createLocalJWKSet, jwtVerify } from 'jose'
import { createIdentity } from '../identity/src/auth.ts'
import { unstable_splitSqlQuery } from 'wrangler'
import { createTeamRuntime } from './team-runtime.mjs'

const root = resolve('.wrangler')
assert.ok(process.argv.slice(2).every(arg => arg === '--rollback'), 'Only --rollback is supported')
const rollback = process.argv.includes('--rollback')
const rollbackRef = '723f15f50ed616c426d663623473bb65eb5ede81'
const directory = mkdtempSync(resolve(root, 'team-recovery-'))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')
let source, restored
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCJkAAAAASUVORK5CYII=', 'base64')
async function request(runtime, path, method = 'GET', body, email = 'admin@example.com') {
  return runtime.worker.fetch(runtime.origin + path, { method, headers: { origin: runtime.origin, 'content-type': 'application/json', 'cf-access-jwt-assertion': await runtime.jwt(email) }, ...(body ? { body: JSON.stringify(body) } : {}) })
}
async function data(response) { assert.equal(response.status, 200, 'Expected successful HTTP response'); return (await response.json()).data }
async function exportDatabase(runtime, binding, worker) {
  const db = await runtime.mf.getD1Database(binding, worker)
  // Same local export facility used by the installed Wrangler d1 export command.
  return (await db.prepare('PRAGMA miniflare_d1_export(?,?,?);').bind(false, false).raw())[0].join('\n')
}
try {
  source = await createTeamRuntime()
  const category = await data(await request(source, '/api/admin/categories', 'POST', { expected_version: 0, category: { title: '恢复演练' } }))
  const uploaded = await data(await source.worker.fetch(source.origin + '/api/admin/icons', { method: 'POST', headers: { origin: source.origin, 'content-type': 'image/png', 'cf-access-jwt-assertion': await source.jwt('admin@example.com') }, body: png }))
  await data(await request(source, '/api/admin/apps', 'POST', { expected_version: category.version, app: {
    title: "研究工具 '甲'\n第二行", category_id: category.id, url: 'https://app.example.com', source_url: 'http://192.168.1.2:3000',
    access: 'restricted', allowed_user_ids: [source.user.id], icon: uploaded.url,
  } }))
  const expected = await data(await request(source, '/api/admin/export'))
  const adminLogin = await source.identity.fetch(source.authOrigin + '/api/auth/sign-in/username', { method: 'POST', headers: { origin: source.authOrigin, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.2' }, body: JSON.stringify({ username: 'administrator', password: source.password }) })
  assert.equal(adminLogin.status, 200)
  const adminCookie = adminLogin.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const provision = createIdentity({ database: await source.mf.getD1Database('AUTH_DB', 'identity'), baseURL: source.authOrigin, secret: source.secret })
  const client = await provision.api.adminCreateOAuthClient({ headers: new Headers({ cookie: adminCookie }), body: {
    client_name: 'Recovery drill', redirect_uris: ['https://app.example.com/callback'], skip_consent: true,
    token_endpoint_auth_method: 'client_secret_basic', require_pkce: false,
    scope: 'openid profile email', grant_types: ['authorization_code'], response_types: ['code'],
  } })
  const originalKeys = await (await source.identity.fetch(source.authOrigin + '/api/auth/jwks')).json()
  assert.ok(originalKeys.keys.length > 0)
  const files = []
  for (const [file, binding, worker] of [['navigation.sql', 'DB', 'navigation'], ['identity.sql', 'AUTH_DB', 'identity']]) {
    const sql = await exportDatabase(source, binding, worker)
    writeFileSync(resolve(directory, file), sql)
    files.push({ file, sha256: sha(sql) })
  }
  mkdirSync(resolve(directory, 'icons'))
  const bucket = await source.mf.getR2Bucket('ICONS', 'navigation')
  const icons = []
  let cursor
  do {
    const page = await bucket.list({ cursor })
    for (const item of page.objects) {
      const object = await bucket.get(item.key), bytes = Buffer.from(await object.arrayBuffer())
      const file = `icons/${item.key}`
      writeFileSync(resolve(directory, file), bytes)
      files.push({ file, sha256: sha(bytes) }); icons.push({ key: item.key, file, httpMetadata: object.httpMetadata })
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  const manifest = { format: 'iteinav-recovery-drill', version: 1, catalog_version: expected.version, files, icons }
  writeFileSync(resolve(directory, 'manifest.json'), JSON.stringify(manifest, null, 2))
  const secret = source.secret, password = source.password, memberId = source.user.id
  await source.dispose(); source = null

  // Start with empty storage, not a copy of the first runtime's filesystem.
  restored = await createTeamRuntime(undefined, undefined, { initialize: false, secret })
  const saved = JSON.parse(readFileSync(resolve(directory, 'manifest.json'), 'utf8'))
  for (const item of saved.files) assert.equal(sha(readFileSync(resolve(directory, item.file))), item.sha256, `Backup checksum: ${item.file}`)
  for (const [file, binding, worker] of [['navigation.sql', 'DB', 'navigation'], ['identity.sql', 'AUTH_DB', 'identity']]) {
    const db = await restored.mf.getD1Database(binding, worker)
    const statements = unstable_splitSqlQuery(readFileSync(resolve(directory, file), 'utf8'))
    await db.batch([db.prepare('PRAGMA defer_foreign_keys=ON'), ...statements.map(sql => db.prepare(sql))])
  }
  const targetBucket = await restored.mf.getR2Bucket('ICONS', 'navigation')
  for (const item of saved.icons) await targetBucket.put(item.key, readFileSync(resolve(directory, item.file)), { httpMetadata: item.httpMetadata })
  assert.deepEqual(await data(await request(restored, '/api/admin/export')), expected)
  const visible = await data(await request(restored, '/api/apps', 'GET', undefined, 'member@example.com'))
  assert.equal(visible.apps.length, 1)
  assert.equal(visible.apps[0].source_url, undefined)
  const image = await request(restored, uploaded.url, 'GET', undefined, 'member@example.com')
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png)
  const login = await restored.identity.fetch(restored.authOrigin + '/api/auth/sign-in/username', { method: 'POST', headers: { origin: restored.authOrigin, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1' }, body: JSON.stringify({ username: 'member', password }) })
  assert.equal(login.status, 200)
  assert.equal((await login.json()).user.id, memberId)
  assert.deepEqual(await (await restored.identity.fetch(restored.authOrigin + '/api/auth/jwks')).json(), originalKeys)
  const cookie = login.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
  const metadata = await (await restored.identity.fetch(restored.authOrigin + '/api/auth/.well-known/openid-configuration')).json()
  const query = new URLSearchParams({ client_id: client.client_id, redirect_uri: client.redirect_uris[0], response_type: 'code', scope: 'openid profile email', state: 'recovery-state', nonce: 'recovery-nonce' })
  const authorize = await restored.identity.fetch(metadata.authorization_endpoint + '?' + query, { headers: { cookie, accept: 'text/html', 'sec-fetch-mode': 'navigate', 'cf-connecting-ip': '192.0.2.1' } })
  let callback
  if (authorize.status === 302) callback = new URL(authorize.headers.get('location'))
  else { assert.equal(authorize.status, 200); const redirected = await authorize.json(); assert.equal(redirected.redirect, true); callback = new URL(redirected.url) }
  assert.equal(callback.origin + callback.pathname, client.redirect_uris[0])
  assert.equal(callback.searchParams.get('state'), 'recovery-state')
  assert.ok(callback.searchParams.get('code'))
  const token = await restored.identity.fetch(metadata.token_endpoint, { method: 'POST', headers: {
    'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '192.0.2.1',
    authorization: 'Basic ' + Buffer.from(client.client_id + ':' + client.client_secret).toString('base64'),
  }, body: new URLSearchParams({ grant_type: 'authorization_code', code: callback.searchParams.get('code'), redirect_uri: client.redirect_uris[0] }).toString() })
  assert.equal(token.status, 200, 'Restored private key and original client secret must issue a token')
  const verified = await jwtVerify((await token.json()).id_token, createLocalJWKSet(originalKeys), { issuer: metadata.issuer, audience: client.client_id, algorithms: ['ES256'] })
  assert.equal(verified.payload.sub, memberId)
  assert.equal(verified.payload.email, 'member@example.com')
  assert.equal(verified.payload.nonce, 'recovery-nonce')
  console.log('PASS: full local D1/R2 recovery; original IDs, permissions, passwords, client credentials and private signing key work through a new OIDC flow.')
  if (rollback) {
    // Build the actual previous team Worker without touching the checkout or cloud.
    const archive = resolve(directory, 'previous.tar'), previous = resolve(directory, 'previous')
    mkdirSync(previous)
    execFileSync('git', ['archive', '--format=tar', '--output', archive, rollbackRef, 'worker', 'shared'])
    execFileSync('tar', ['-xf', archive, '-C', previous])
    const config = resolve(previous, 'wrangler.json')
    writeFileSync(config, JSON.stringify({ name: 'iteinav-local-rollback', main: 'worker/team/index.ts', compatibility_date: '2026-09-11', compatibility_flags: ['nodejs_compat'] }))
    execFileSync(process.execPath, [resolve('node_modules/wrangler/bin/wrangler.js'), 'deploy', '--dry-run', '--config', config, '--outdir', resolve(previous, 'build')], { env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }, stdio: 'pipe' })
    assert.ok((await request(restored, '/api/apps')).headers.get('x-request-id'))
    await restored.replaceNavigation(resolve(previous, 'build/index.js'))
    const prior = await request(restored, '/api/apps', 'GET', undefined, 'member@example.com')
    assert.equal(prior.headers.get('x-request-id'), null, 'Previous Worker predates request logging; swapping current code must not satisfy this drill')
    assert.deepEqual(await data(prior), visible)
    assert.deepEqual(await data(await request(restored, '/api/admin/export')), expected)
    assert.equal((await request(restored, '/api/admin/catalog', 'GET', undefined, 'member@example.com')).status, 403)
    const oldImage = await request(restored, uploaded.url, 'GET', undefined, 'member@example.com')
    assert.equal(oldImage.headers.get('content-type'), 'image/png')
    assert.deepEqual(Buffer.from(await oldImage.arrayBuffer()), png)
    const written = await data(await request(restored, '/api/admin/categories', 'POST', { expected_version: expected.version, category: { title: '回滚后写入' } }))
    const previousData = await data(await request(restored, '/api/admin/export'))
    assert.equal(previousData.version, expected.version + 1)
    assert.ok(previousData.categories.some(item => item.id === written.id && item.title === '回滚后写入'))
    assert.deepEqual(previousData.apps, expected.apps)
    await restored.replaceNavigation()
    const upgraded = await request(restored, '/api/admin/export')
    assert.ok(upgraded.headers.get('x-request-id'), 'Current Worker must be active again')
    assert.deepEqual(await data(upgraded), previousData)
    assert.equal((await data(await request(restored, '/api/apps', 'GET', undefined, 'member@example.com'))).apps.length, 1)
    console.log(`PASS: local navigation rollback to ${rollbackRef}, authenticated reads, R2, old-version writes and re-upgrade preserve restored data.`)
  }
  console.log('Local evidence only: Cloudflare deployment, bindings and Worker Version rollback remain unverified.')
} finally {
  await source?.dispose(); await restored?.dispose()
  const child = relative(root, directory)
  if (!child.startsWith('team-recovery-') || child.includes('..')) throw new Error('Unsafe recovery cleanup path')
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
