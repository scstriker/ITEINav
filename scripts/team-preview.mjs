// Local-only ingress fixture. This file is never part of a Worker bundle.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { createTeamRuntime } from './team-runtime.mjs'

const runtime = await createTeamRuntime()
const { worker, identity, jwt, origin, authOrigin, password, dispose } = runtime
const csrf = randomUUID()
const admin = await jwt('admin@example.com')
async function seed(path, body) {
  const response = await worker.fetch(origin + path, { method: 'POST', headers: { origin, 'content-type': 'application/json', 'cf-access-jwt-assertion': admin }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(await response.text())
  return (await response.json()).data
}
let version = 0
const categories = []
for (const title of ['工作协同', '研究与开发', '知识资源']) { const saved = await seed('/api/admin/categories', { expected_version: version, category: { title } }); categories.push(saved.id); version = saved.version }
const child = await seed('/api/admin/categories', { expected_version: version, category: { title: '智能助手', parent_id: categories[1] } }); version = child.version
for (const [title, description, category_id, network_type, auth_mode, tags] of [
  ['团队工作台', '项目进展、日常任务与团队协作的统一工作空间。', categories[0], 'internal', 'oidc', ['协作', '项目']],
  ['文档协作', '在线整理会议记录、项目文档与团队知识。', categories[0], 'internal', 'oidc', ['文档']],
  ['研究助手', '检索研究资料，整理要点并辅助撰写分析。', child.id, 'internal', 'proxy', ['AI', '科研']],
  ['代码仓库', '管理项目代码、版本与开发协作。', categories[1], 'external', 'separate', ['开发']],
  ['标准资料库', '查找仪器仪表相关标准、指南与参考资料。', categories[2], 'internal', 'proxy', ['标准', '资料']],
  ['产品使用指南', '查阅工具说明与常见问题。', categories[2], 'external', 'separate', ['帮助']],
]) { const saved = await seed('/api/admin/apps', { expected_version: version, app: { title, description, category_id, network_type, auth_mode, tags, url: `https://app${version}.example.com` } }); version = saved.version }

for (const [year, week] of [[2026, 43], [2026, 44], [2026, 45], [2027, 1]]) {
  const saved = await seed('/api/admin/radar-issues', { expected_version: version, issue: { year, week, url: `https://news.example.com/${year}/${week}` } })
  version = saved.version
}
for (let i = 1; i <= 6; i++) {
  const saved = await seed('/api/admin/apps', { expected_version: version, app: { title: `工作应用 ${i}`, category_id: categories[0], url: `https://tool${i}.example.com` } })
  version = saved.version
}

function server(kind, port) {
  return createServer(async (incoming, outgoing) => {
    try {
      const expected = kind === 'navigation' ? origin : authOrigin
      if (incoming.headers.host !== new URL(expected).host) { outgoing.writeHead(421); outgoing.end('Use localhost'); return }
      const url = new URL(incoming.url, expected)
      if (kind === 'navigation' && url.pathname === '/__local') {
        if (incoming.method === 'POST') {
          const chunks = []; for await (const chunk of incoming) { chunks.push(chunk); if (Buffer.concat(chunks).length > 1024) throw new Error('Body too large') }
          const form = new URLSearchParams(Buffer.concat(chunks).toString())
          if (form.get('csrf') !== csrf || !['admin', 'member', 'anonymous'].includes(form.get('role'))) { outgoing.writeHead(403); outgoing.end(); return }
          outgoing.writeHead(303, { location: '/', 'set-cookie': `local-role=${form.get('role')}; Path=/; HttpOnly; SameSite=Strict`, 'cache-control': 'no-store' }); outgoing.end(); return
        }
        outgoing.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        outgoing.end(`<!doctype html><html lang="zh-CN"><title>ITEINav 本地验收入口</title><h1>本地验收入口</h1><p>仅用于本机测试。Access 签名由本地夹具生成，身份与业务使用真实本地 Worker/D1。</p><form method="post"><input type="hidden" name="csrf" value="${csrf}"><label>测试身份<select name="role"><option value="admin">管理员</option><option value="member">成员</option><option value="anonymous">匿名</option></select></label><button>进入工作空间</button></form><p><a href="${authOrigin}/sign-in.html">身份登录页</a> · 本地账号 administrator / member；临时密码保存在忽略的 integration/preview.local.json。</p></html>`); return
      }
      const headers = new Headers()
      for (const [key, value] of Object.entries(incoming.headers)) if (!['host', 'connection', 'content-length', 'cf-access-jwt-assertion'].includes(key) && value) headers.set(key, Array.isArray(value) ? value.join(',') : value)
      if (kind === 'navigation') {
        const role = incoming.headers.cookie?.match(/(?:^|;\s*)local-role=(admin|member)(?:;|$)/)?.[1]
        if (role) headers.set('cf-access-jwt-assertion', await jwt(role === 'admin' ? 'admin@example.com' : 'member@example.com'))
      }
      const chunks = []; let size = 0
      for await (const chunk of incoming) { size += chunk.length; if (size > 3 * 1024 * 1024) throw new Error('Body too large'); chunks.push(chunk) }
      const response = await (kind === 'navigation' ? worker : identity).fetch(url.href, { method: incoming.method, headers, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}), redirect: 'manual' })
      const responseHeaders = Object.fromEntries(response.headers); const cookies = response.headers.getSetCookie()
      if (cookies.length) responseHeaders['set-cookie'] = cookies
      outgoing.writeHead(response.status, responseHeaders); outgoing.end(Buffer.from(await response.arrayBuffer()))
    } catch { outgoing.writeHead(500); outgoing.end('Local preview request failed') }
  }).listen(port, '127.0.0.1')
}
const nav = server('navigation', 8790), auth = server('identity', 8789)
writeFileSync(new URL('../integration/preview.local.json', import.meta.url), JSON.stringify({ username: 'administrator', memberUsername: 'member', password, origin, authOrigin }, null, 2))
console.log('Local preview ready: http://localhost:8790/__local (Access fixture; ephemeral D1/R2). Stop with Ctrl+C.')
let closing = false
async function close() { if (closing) return; closing = true; nav.close(); auth.close(); await dispose(); process.exit(0) }
process.on('SIGINT', close); process.on('SIGTERM', close)
