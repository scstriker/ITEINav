// Destructive recovery is exercised only against disposable local runtimes.
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import { createHash } from 'node:crypto'
import { unstable_splitSqlQuery } from 'wrangler'
import { createTeamRuntime } from './team-runtime.mjs'

const root = resolve('.wrangler')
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
  console.log('PASS: full local D1 SQL and R2 bytes/metadata restored into empty storage; IDs, permissions, passwords and encrypted signing keys preserved. No cloud deployment or version rollback claimed.')
} finally {
  await source?.dispose(); await restored?.dispose()
  const child = relative(root, directory)
  if (!child.startsWith('team-recovery-') || child.includes('..')) throw new Error('Unsafe recovery cleanup path')
  rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
