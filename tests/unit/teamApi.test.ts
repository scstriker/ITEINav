import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { readFileSync } from 'node:fs'
import { createSqliteD1 } from '../helpers/d1Sqlite'
import { handleTeam, type TeamEnv } from '../../worker/team/app'

let signing: Awaited<ReturnType<typeof generateKeyPair>>
let keys: ReturnType<typeof createLocalJWKSet>
const origin = 'https://nav.example.com'
const accounts = new Map([
  ['admin@example.com', { id: 'admin-1', username: 'administrator', email: 'admin@example.com', role: 'admin', active: true }],
  ['member@example.com', { id: 'member-1', username: 'member', email: 'member@example.com', role: 'user', active: true }],
])
const disposals: (() => void)[] = []
beforeAll(async () => {
  signing = await generateKeyPair('RS256')
  keys = createLocalJWKSet({ keys: [{ ...await exportJWK(signing.publicKey), kid: 'test-key' }] })
})
afterEach(() => { disposals.splice(0).forEach(close => close()); accounts.get('member@example.com')!.active = true })
function fixture(seedSQL?: string) {
  const db = createSqliteD1(readFileSync('schema.sql', 'utf8'))
  if (seedSQL) db.sqlite.exec(seedSQL)
  db.sqlite.exec(readFileSync('migrations/0001_team.sql', 'utf8'))
  disposals.push(db.close)
  const env: TeamEnv = {
    DB: db.db, PUBLIC_ORIGIN: origin, ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com', ACCESS_AUD: 'team-aud',
    IDENTITY: { async getAccountByEmail(email) { return accounts.get(email) ?? null } },
  }
  async function request(path: string, { email = 'admin@example.com', method = 'GET', body, token, headers = {} }:
    { email?: string; method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}) {
    const assertion = token ?? await new SignJWT({ email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setIssuer('https://test.cloudflareaccess.com').setAudience('team-aud').setSubject(email).setIssuedAt().setExpirationTime('5m').sign(signing.privateKey)
    return handleTeam(new Request(origin + path, { method, headers: {
      'cf-access-jwt-assertion': assertion, ...(method !== 'GET' ? { origin, 'content-type': 'application/json' } : {}), ...headers,
    }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }), env, keys)
  }
  return { env, request, db }
}
describe('team HTTP boundary', () => {
  it('rejects anonymous and forged headers, and resolves a signed identity to its current account', async () => {
    const { env, request } = fixture()
    const anonymous = await handleTeam(new Request(origin + '/api/me', { headers: { 'cf-access-authenticated-user-email': 'admin@example.com' } }), env, keys)
    expect(anonymous.status).toBe(401)
    expect(anonymous.headers.get('cache-control')).toBe('no-store')
    expect((await request('/api/me', { token: 'forged' })).status).toBe(401)
    const member = await request('/api/me', { email: 'member@example.com' })
    expect(member.status).toBe(200)
    expect(await member.json()).toMatchObject({ code: 0, data: { id: 'member-1', username: 'member', role: 'user' } })
    accounts.get('member@example.com')!.active = false
    expect((await request('/api/me', { email: 'member@example.com' })).status).toBe(403)
  })
  it('lets an administrator create a catalog while filtering restricted and disabled apps and source configuration for members', async () => {
    const { request } = fixture()
    const initial = await request('/api/admin/catalog')
    expect(initial.status).toBe(200)
    let version = (await initial.json()).data.version
    const category = await request('/api/admin/categories', { method: 'POST', body: { expected_version: version, category: { title: '开发工具', parent_id: null, enabled: true, access: 'all', sort: 0 } } })
    expect(category.status).toBe(200)
    const created = (await category.json()).data
    version = created.version
    const app = { category_id: created.id, title: '内部 Agent', url: 'https://agent.example.com', description: '协作助手', tags: ['AI'], network_type: 'internal', enabled: true, access: 'all', allowed_user_ids: [], auth_mode: 'proxy', source_url: 'http://192.168.1.3:3000', deployment_notes: 'Tunnel 内部配置', icon: '', sort: 0 }
    const saved = await request('/api/admin/apps', { method: 'POST', body: { expected_version: version, app } })
    expect(saved.status).toBe(200)
    version = (await saved.json()).data.version
    for (const extra of [{ title: '仅管理员', access: 'admin' }, { title: '已停用', enabled: false }, { title: '他人专用', access: 'restricted', allowed_user_ids: ['someone-else'] }]) {
      const response = await request('/api/admin/apps', { method: 'POST', body: { expected_version: version, app: { ...app, ...extra } } })
      expect(response.status).toBe(200)
      version = (await response.json()).data.version
    }
    const visible = await (await request('/api/apps', { email: 'member@example.com' })).json()
    expect(visible.data.apps.map((item: { title: string }) => item.title)).toEqual(['内部 Agent'])
    expect(JSON.stringify(visible)).not.toMatch(/192\.168|source_url|deployment_notes|allowed_user_ids/)
    expect((await request('/api/admin/apps', { email: 'member@example.com', method: 'POST', body: { expected_version: version, app } })).status).toBe(403)
    expect((await request('/api/admin/apps', { method: 'POST', headers: { origin: 'https://evil.example.com' }, body: { expected_version: version, app } })).status).toBe(403)
    expect((await request('/api/admin/catalog', { email: 'member@example.com' })).status).toBe(403)
  })
  it('updates, reorders and deletes with atomic global versions, rejecting stale concurrent writes', async () => {
    const { request } = fixture()
    const first = (await (await request('/api/admin/categories', { method: 'POST', body: { expected_version: 0, category: { title: '一' } } })).json()).data
    const second = (await (await request('/api/admin/categories', { method: 'POST', body: { expected_version: first.version, category: { title: '二' } } })).json()).data
    const input = { title: '应用', category_id: first.id, url: 'https://tool.example.com' }
    const created = (await (await request('/api/admin/apps', { method: 'POST', body: { expected_version: second.version, app: input } })).json()).data
    const edits = await Promise.all(['版本甲', '版本乙'].map(title => request(`/api/admin/apps/${created.id}`, { method: 'PUT', body: { expected_version: created.version, app: { ...input, title } } })))
    expect(edits.map(response => response.status).sort()).toEqual([200, 409])
    const before = (await (await request('/api/admin/catalog')).json()).data
    const moved = await request('/api/admin/reorder', { method: 'POST', body: { expected_version: before.version,
      categories: [{ id: second.id, parent_id: null }, { id: first.id, parent_id: second.id }], apps: [{ id: created.id, category_id: second.id }] } })
    expect(moved.status).toBe(200)
    const after = (await (await request('/api/admin/catalog')).json()).data
    expect(after.apps[0].category_id).toBe(second.id)
    expect(after.categories.map((row: { id: number }) => row.id)).toEqual([second.id, first.id])
    const invalid = await request('/api/admin/reorder', { method: 'POST', body: { expected_version: after.version,
      categories: [{ id: second.id, parent_id: first.id }, { id: first.id, parent_id: second.id }], apps: [] } })
    expect(invalid.status).toBe(422)
    expect((await (await request('/api/admin/catalog')).json()).data).toEqual(after)
    expect((await request(`/api/admin/categories/${second.id}`, { method: 'DELETE', body: { expected_version: after.version } })).status).toBe(409)
    const removed = await request(`/api/admin/apps/${created.id}`, { method: 'DELETE', body: { expected_version: after.version } })
    expect(removed.status).toBe(200)
    const version = (await removed.json()).data.version
    const updatedCategory = await request(`/api/admin/categories/${first.id}`, { method: 'PUT', body: { expected_version: version, category: { title: '新分类', parent_id: null, access: 'admin' } } })
    expect(updatedCategory.status).toBe(200)
    expect((await (await request('/api/apps', { email: 'member@example.com' })).json()).data.categories.map((row: { title: string }) => row.title)).toEqual(['二'])
  })
  it('previews NavSphere without writing and restores a versioned export atomically', async () => {
    const { request } = fixture()
    const document = { format: 'navsphere', schema_version: 1, data: { navigationItems: [{ id: 'tools', title: '工具', items: [
      { id: 'build', title: '构建平台', href: 'https://build.example.com', enabled: true, icon: 'https://cdn.example.com/icon.svg' },
    ], subCategories: [{ id: 'agents', title: 'Agent', enabled: true, items: [{ id: 'agent', title: '助手', href: 'https://agent.example.com', enabled: false }] }] }] } }
    const preview = await request('/api/admin/import/preview', { method: 'POST', body: { document } })
    expect(preview.status).toBe(200)
    const normalized = (await preview.json()).data
    expect(normalized.document.categories).toHaveLength(2)
    expect(normalized.document.apps.map((row: { enabled: boolean }) => row.enabled)).toEqual([true, false])
    expect(normalized.warnings).toContain('外部图标未导入，请重新上传受控图标')
    expect((await (await request('/api/admin/catalog')).json()).data).toEqual({ version: 0, categories: [], apps: [] })
    const malformed = structuredClone(normalized.document)
    malformed.apps.push({ ...malformed.apps[0], id: 3, url: 'javascript:alert(1)' })
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: 0, document: malformed } })).status).toBe(422)
    expect((await (await request('/api/admin/catalog')).json()).data.version).toBe(0)
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: 0, document: normalized.document } })).status).toBe(200)
    const exported = (await (await request('/api/admin/export')).json()).data
    expect(exported).toMatchObject({ format: 'iteinav', schema_version: 1, version: 1 })
    const app = exported.apps[0]
    expect((await request(`/api/admin/apps/${app.id}`, { method: 'DELETE', body: { expected_version: 1 } })).status).toBe(200)
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: 2, document: exported } })).status).toBe(200)
    const restored = (await (await request('/api/admin/export')).json()).data
    expect(restored.apps).toEqual(exported.apps)
    expect(restored.categories).toEqual(exported.categories)
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: 2, document: exported } })).status).toBe(409)
    expect((await request('/api/admin/import/preview', { method: 'POST', body: { document: { ...exported, schema_version: 99 } } })).status).toBe(422)
  })
  it('rate limits administrator writes without changing catalog data', async () => {
    const { request } = fixture()
    const document = { format: 'iteinav', schema_version: 1, categories: [], apps: [] }
    for (let i = 0; i < 30; i++) expect((await request('/api/admin/import/preview', { method: 'POST', body: { document } })).status).toBe(200)
    const exceeded = await request('/api/admin/import/preview', { method: 'POST', body: { document } })
    expect(exceeded.status).toBe(429)
    expect(exceeded.headers.get('retry-after')).toBe('60')
    expect((await (await request('/api/admin/catalog')).json()).data.version).toBe(0)
  })
  it('fails closed for invalid claims, dependency failures, unknown hosts and legacy entry points', async () => {
    const { env, request } = fixture()
    for (const fields of [{ aud: 'other' }, { iss: 'https://attacker.example.com' }, { exp: 1 }, { type: 'service' }]) {
      const token = await new SignJWT({ email: 'admin@example.com', type: 'app', sub: 'subject', iat: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 60, iss: 'https://test.cloudflareaccess.com', aud: 'team-aud', ...fields }).setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).sign(signing.privateKey)
      expect((await request('/api/me', { token })).status).toBe(401)
    }
    for (const path of ['/api/auth/login', '/api/install/status', '/api/recover', '/api/public', '/api/bookmarks', '/api/data']) {
      expect((await request(path)).status).toBe(404)
    }
    expect((await handleTeam(new Request('https://preview.example.com/api/me'), env, keys)).status).toBe(421)
    expect((await handleTeam(new Request(origin + '/api/me'), { ...env, ACCESS_AUD: '' }, keys)).status).toBe(503)
    env.IDENTITY = { async getAccountByEmail() { throw new Error('offline') } }
    expect((await request('/api/me')).status).toBe(503)
  })
  it('preserves existing bookmark identities while keeping migrated applications disabled pending review', async () => {
    const { request } = fixture("INSERT INTO categories(id,title,is_private,created_at) VALUES(7,'旧分类',0,1); INSERT INTO bookmarks(id,category_id,title,url,created_at) VALUES(42,7,'旧站点','http://192.168.1.2:8080',1)")
    const catalog = (await (await request('/api/admin/catalog')).json()).data
    expect(catalog.apps[0]).toMatchObject({ id: 42, category_id: 7, title: '旧站点', enabled: false, access: 'admin' })
    expect((await (await request('/api/apps', { email: 'member@example.com' })).json()).data.apps).toEqual([])
    const backup = (await (await request('/api/admin/export')).json()).data
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: 0, document: backup } })).status).toBe(200)
    expect((await request('/api/admin/apps/42', { method: 'PUT', body: { expected_version: 1, app: { ...backup.apps[0], enabled: true } } })).status).toBe(422)
    expect((await (await request('/api/admin/catalog')).json()).data.apps[0].url).toBe('http://192.168.1.2:8080')
  })
  it('rolls back the whole replacement when storage fails after part of an import', async () => {
    const { db, request } = fixture()
    const first = { format: 'navsphere', schema_version: 1, data: { navigationItems: [{ id: 'kept', title: '保留分类', items: [{ title: '保留应用', href: 'https://kept.example.com' }] }] } }
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: 0, document: first } })).status).toBe(200)
    const before = (await (await request('/api/admin/export')).json()).data
    db.sqlite.exec("CREATE TRIGGER fail_import BEFORE INSERT ON bookmarks WHEN NEW.title = '故障应用' BEGIN SELECT RAISE(ABORT, 'injected storage failure'); END")
    const document = structuredClone(before)
    document.apps.push({ ...document.apps[0], id: 2, title: '故障应用' })
    expect((await request('/api/admin/import', { method: 'POST', body: { expected_version: before.version, document } })).status).toBe(503)
    expect((await (await request('/api/admin/export')).json()).data).toEqual(before)
  })
})
