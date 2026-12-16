import assert from 'node:assert/strict'
import { createTeamRuntime } from './team-runtime.mjs'

const initialPassword = 'TestInitial123'
const mails = []
const runtime = await createTeamRuntime(undefined, undefined, {
  session: true, d1Icons: true,
  identityBindings: { MEMBER_INITIAL_PASSWORD: initialPassword, RESEND_API_KEY: 'test-only', RESEND_FROM: 'accounts@example.org' },
  identityOutbound: async request => {
    assert.equal(request.url, 'https://api.resend.com/emails')
    assert.equal(request.method, 'POST')
    assert.equal(request.headers.get('authorization'), 'Bearer test-only')
    assert.match(request.headers.get('idempotency-key'), /^iteinav\/(activation|recovery)\//)
    mails.push(await request.json())
    return Response.json({ id: 'test-message' })
  },
})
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
async function mailCode(index, address) {
  for (let i = 0; i < 40 && !mails[index]; i++) await new Promise(resolve => setTimeout(resolve, 25))
  assert.deepEqual(mails[index]?.to, [address])
  const code = /验证码为 ([\da-f]{8})/.exec(mails[index].text)?.[1]
  assert.ok(code)
  return code
}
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
  const provision = '/api/auth/iteinav/provision-members'
  const recovery = '/api/auth/iteinav/recovery'
  const finish = '/api/auth/iteinav/complete'
  const email = 'starter@example.org'
  const members = [{ name: 'New member', username: 'new_member', email }, { name: 'Waiting member', username: 'waiting', email: 'waiting@example.org' }]
  for (const [cookie, expected] of [['', 401], [member, 403]]) assert.equal((await call(provision, cookie, { preview: false, members })).status, expected)
  for (const [preview, expected] of [[true, 'new'], [false, 'created'], [false, 'pending']]) {
    const batch = await call(provision, admin, { preview, members })
    assert.equal(batch.status, 200, await batch.clone().text())
    assert.deepEqual((await batch.json()).members.map(row => row.status), [expected, expected])
  }
  assert.equal(mails.length, 0, 'Provisioning alone sends no user email')
  assert.equal((await login('new_member', 'Wrong-password')).status, 401)
  const unauthorizedRecovery = await call(recovery, '', { email }, { headers: { origin: 'https://other.example.com' } })
  assert.equal(unauthorizedRecovery.status, 403)
  const unverifiedRecovery = await call(recovery, '', { email: 'waiting@example.org' })
  assert.equal(unverifiedRecovery.status, 200)
  assert.ok((await unverifiedRecovery.json()).challenge)
  const activation = await login('new_member', initialPassword)
  assert.equal(activation.status, 200, await activation.clone().text())
  assert.equal(cookies(activation), '', 'Initial password must never mint a business session')
  const { challenge } = await activation.json()
  const code = await mailCode(0, email)
  assert.equal((await call('/api/apps', cookies(activation))).status, 401)
  assert.equal((await login('new_member', initialPassword)).status, 429, 'A second browser cannot enter or repeatedly trigger an activation')
  const firstPersonalPassword = 'Member12'
  const activationBody = { purpose: 'activation', challenge, code, newPassword: firstPersonalPassword }
  assert.equal((await call(finish, '', { ...activationBody, code: code === '00000000' ? '00000001' : '00000000' })).status, 400)
  for (const newPassword of ['Short1a', 'abcdefgh', '12345678', initialPassword]) {
    const invalid = await call(finish, '', { ...activationBody, newPassword })
    assert.equal(invalid.status, 400)
    assert.equal((await invalid.json()).code, 'INVALID_PASSWORD')
  }
  const completions = await Promise.all([call(finish, '', activationBody), call(finish, '', activationBody)])
  assert.deepEqual(completions.map(response => response.status).sort(), [200, 400], 'Only one activation can consume the code')
  assert.equal((await login('new_member', initialPassword)).status, 401)
  const active = await login('new_member', firstPersonalPassword)
  assert.equal(active.status, 200, await active.clone().text())
  assert.equal((await value(await call('/api/me', cookies(active)))).role, 'user')
  const forgot = await call(recovery, '', { email })
  assert.equal(forgot.status, 200)
  const secondPersonalPassword = 'Reset123'
  const recoveryBody = { purpose: 'recovery', ...(await forgot.json()), code: await mailCode(1, email), newPassword: secondPersonalPassword }
  assert.equal((await call(finish, '', { ...recoveryBody, purpose: 'activation' })).status, 400)
  assert.equal((await call(finish, '', recoveryBody)).status, 200)
  assert.equal((await call('/api/apps', cookies(active))).status, 401)
  assert.equal((await login('new_member', firstPersonalPassword)).status, 401)
  assert.equal((await login('new_member', secondPersonalPassword)).status, 200)
  assert.equal((await call(finish, '', recoveryBody)).status, 400)
  assert.equal(mails.length, 2, 'Recovery for an unverified member must not send mail')
  const legacy = { name: 'Existing member', username: 'existing_member', email: 'existing@example.org' }
  const legacyPassword = 'existing-personal-password1'
  assert.equal((await call('/api/auth/admin/create-user', admin, { name: legacy.name, email: legacy.email,
    password: legacyPassword, role: 'user', data: { username: legacy.username } })).status, 200)
  const oldLegacySession = await login(legacy.username, legacyPassword)
  assert.equal(oldLegacySession.status, 200)
  const eligible = await call(provision, admin, { preview: false, members: [legacy] })
  assert.deepEqual((await eligible.json()).members, [{ username: legacy.username, status: 'existing' }])
  assert.equal((await call('/api/me', cookies(oldLegacySession))).status, 200, 'Roster approval alone preserves the existing login')
  assert.equal(mails.length, 2, 'Roster approval does not send mail')
  const legacyRecovery = await call(recovery, '', { email: legacy.email })
  assert.equal(legacyRecovery.status, 200)
  const legacyCode = await mailCode(2, legacy.email)
  assert.equal((await call(finish, '', { purpose: 'recovery', ...(await legacyRecovery.json()), code: legacyCode, newPassword: secondPersonalPassword })).status, 200)
  assert.equal((await call('/api/me', cookies(oldLegacySession))).status, 401)
  assert.equal((await login(legacy.username, secondPersonalPassword)).status, 200)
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
  console.log('PASS: direct-session username login, bulk provisioning, gated email activation and recovery, roles, CSRF/host checks, D1 icons, weekly editions and v2 backup, revocation, ban and logout.')
} finally { await dispose() }
