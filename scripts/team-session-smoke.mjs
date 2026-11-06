import assert from 'node:assert/strict'
import { createTeamRuntime } from './team-runtime.mjs'

const runtime = await createTeamRuntime(undefined, undefined, { session: true, d1Icons: true })
const { origin, worker, dispose } = runtime
let client = 10
const cookies = response => response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ')
async function call(path, cookie = '', body, options = {}) {
  return worker.fetch(origin + path, { method: options.method ?? (body === undefined ? 'GET' : 'POST'), headers: { origin, cookie, 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.1', ...options.headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'manual' })
}
async function login(username, password = runtime.password) {
  return call('/api/auth/sign-in/username', '', { username, password }, { headers: { 'cf-connecting-ip': `192.0.2.${client++}` } })
}
async function value(response) { assert.equal(response.status, 200); return (await response.json()).data }
try {
  const anonymous = await worker.fetch(origin + '/', { headers: { accept: 'text/html' }, redirect: 'manual' })
  assert.equal(anonymous.status, 302, 'Anonymous page must redirect to the real username/password login')
  assert.equal(new URL(anonymous.headers.get('location'), origin).pathname, '/sign-in')
  assert.equal((await worker.fetch(origin + '/api/apps')).status, 401)
  const loginPage = await worker.fetch(origin + '/sign-in')
  assert.equal(loginPage.status, 200)
  assert.match(await loginPage.text(), /用户名/)
  const adminLogin = await login('administrator')
  assert.equal(adminLogin.status, 200)
  const admin = cookies(adminLogin)
  assert.equal((await value(await call('/api/me', admin))).role, 'admin')
  assert.equal((await call('/api/me', '', undefined, { headers: { 'cf-access-jwt-assertion': await runtime.jwt('admin@example.com') } })).status, 401)
  assert.equal((await call('/api/me', 'better-auth.session_token=forged')).status, 401)
  assert.equal((await worker.fetch('https://wrong.example.com/api/me', { headers: { cookie: admin } })).status, 421)
  const memberLogin = await login('member')
  assert.equal(memberLogin.status, 200)
  const member = cookies(memberLogin)
  assert.equal((await call('/api/admin/catalog', member)).status, 403)
  assert.equal((await call('/api/admin/categories', admin, { expected_version: 0, category: { title: '不应保存' } }, { headers: { origin: 'https://other.example.com' } })).status, 403)
  const category = await value(await call('/api/admin/categories', admin, { expected_version: 0, category: { title: '团队工具' } }))
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jCJkAAAAASUVORK5CYII=', 'base64')
  const uploaded = await worker.fetch(origin + '/api/admin/icons', { method: 'POST', headers: { origin, cookie: admin, 'content-type': 'image/png' }, body: png })
  assert.equal(uploaded.status, 200, 'D1 icons must work without an R2 subscription')
  const icon = (await uploaded.json()).data.url
  const app = await value(await call('/api/admin/apps', admin, { expected_version: category.version, app: { title: '私有导航', category_id: category.id, url: 'https://app.example.com', access: 'restricted', allowed_user_ids: [runtime.user.id], icon } }))
  assert.equal(app.version, 2)
  const image = await call(icon, member)
  assert.equal(image.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await image.arrayBuffer()), png)
  assert.equal((await call(icon)).status, 401)
  assert.equal((await value(await call('/api/apps', member))).apps.length, 1)
  const issue = { year: 2026, week: 45, url: 'https://news.example.com/45', enabled: true }
  assert.equal((await call('/api/admin/radar-issues', member, { expected_version: app.version, issue })).status, 403)
  const edition = await value(await call('/api/admin/radar-issues', admin, { expected_version: app.version, issue }))
  assert.equal((await value(await call('/api/apps', member))).radar_issues[0].week, 45)
  const hidden = await value(await call(`/api/admin/radar-issues/${edition.id}`, admin, { expected_version: edition.version, issue: { ...issue, enabled: false } }, { method: 'PUT' }))
  assert.equal((await value(await call('/api/apps', member))).radar_issues.length, 0)
  const backup = await value(await call('/api/admin/export', admin))
  assert.equal(backup.schema_version, 2)
  assert.equal(backup.radar_issues[0].enabled, false)
  assert.equal((await call(`/api/admin/radar-issues/${edition.id}`, admin, { expected_version: hidden.version }, { method: 'DELETE' })).status, 200)
  const newPassword = runtime.password + '-reset'
  assert.equal((await call('/api/auth/admin/set-user-password', admin, { userId: runtime.user.id, newPassword })).status, 200)
  assert.equal((await call('/api/auth/admin/revoke-user-sessions', admin, { userId: runtime.user.id })).status, 200)
  assert.equal((await call('/api/apps', member)).status, 401)
  assert.equal((await login('member')).status, 401)
  const newMember = await login('member', newPassword)
  assert.equal(newMember.status, 200)
  assert.equal((await call('/api/auth/admin/ban-user', admin, { userId: runtime.user.id })).status, 200)
  assert.ok([401, 403].includes((await call('/api/apps', cookies(newMember))).status))
  assert.ok([401, 403].includes((await login('member', newPassword)).status))
  assert.equal((await call('/api/auth/sign-out', admin, {})).status, 200)
  assert.equal((await call('/api/admin/catalog', admin)).status, 401)
  assert.equal((await call('/api/apps')).headers.get('cache-control'), 'no-store')
  console.log('PASS: direct-session username login, roles, CSRF/host checks, D1 icons, weekly editions and v2 backup, password reset, revocation, ban and logout; no Access fixture used for authorization.')
} finally { await dispose() }
