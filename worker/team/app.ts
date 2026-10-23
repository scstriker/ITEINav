import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import type { TeamAccount } from '../../shared/team'
import { readBoundedBody } from '../../shared/boundedBody'
import { invalid, TeamError } from './errors'
import { appInput, categoryInput, integer, object, validateRelations } from './validation'
import { commit, insertApp, insertCategory, limitWrites, readCatalog, updateApp, updateCategory, visibleCatalog } from './store'
import { buildColumnUpdateChunks } from '../lib/db/sort'
import { parseImport } from './import'
export interface TeamEnv {
  DB: D1Database
  PUBLIC_ORIGIN: string
  ACCESS_TEAM_DOMAIN: string
  ACCESS_AUD: string
  IDENTITY: { getAccountByEmail(email: string): Promise<{ id: string; username: string; email: string; role: string; active: boolean } | null> }
  ASSETS?: { fetch(request: Request): Promise<Response> }
}
const jwks = new Map<string, JWTVerifyGetKey>()
function reply(data: unknown, status = 200, code: string | number = 0, msg = '') {
  return Response.json({ code, msg, data }, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } })
}
async function authenticate(request: Request, env: TeamEnv, keys?: JWTVerifyGetKey): Promise<TeamAccount> {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN) || !env.ACCESS_AUD || !env.PUBLIC_ORIGIN) {
    throw new TeamError(503, 'not_configured', '身份配置尚未完成')
  }
  if (new URL(request.url).origin !== env.PUBLIC_ORIGIN) throw new TeamError(421, 'wrong_origin', '请使用正式入口')
  let email: string
  try {
    const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`
    if (!keys) {
      if (!jwks.has(issuer)) jwks.set(issuer, createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)))
      keys = jwks.get(issuer)!
    }
    const { payload } = await jwtVerify(request.headers.get('cf-access-jwt-assertion') ?? '', keys, {
      issuer, audience: env.ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'email'],
    })
    if (payload.type !== 'app' || typeof payload.email !== 'string' || !payload.sub) throw new Error('Invalid identity')
    email = payload.email
  } catch { throw new TeamError(401, 'unauthorized', '请登录后访问') }
  let account
  try { account = await env.IDENTITY.getAccountByEmail(email) }
  catch { throw new TeamError(503, 'identity_unavailable', '身份服务暂时不可用') }
  if (!account?.active || !['admin', 'user'].includes(account.role)) throw new TeamError(403, 'forbidden', '账号未启用或没有访问权限')
  return { ...account, role: account.role as TeamAccount['role'] }
}
export async function handleTeam(request: Request, env: TeamEnv, keys?: JWTVerifyGetKey): Promise<Response> {
  try {
    const account = await authenticate(request, env, keys)
    const path = new URL(request.url).pathname
    if (request.method === 'GET' && path === '/api/me') return reply({ id: account.id, username: account.username, role: account.role })
    if (request.method === 'GET' && path === '/api/apps') return reply(visibleCatalog(await readCatalog(env.DB), account, new URL(request.url).searchParams.get('q') ?? ''))
    if (path.startsWith('/api/admin/')) {
      if (account.role !== 'admin') throw new TeamError(403, 'forbidden', '仅管理员可执行此操作')
      if (request.method === 'GET' && path === '/api/admin/catalog') return reply(await readCatalog(env.DB))
      if (request.method === 'GET' && path === '/api/admin/export') return reply({ format: 'iteinav', schema_version: 1, ...await readCatalog(env.DB) })
      if (request.method !== 'GET') {
        if (request.headers.get('origin') !== env.PUBLIC_ORIGIN) throw new TeamError(403, 'forbidden_origin', '请求来源不符')
        await limitWrites(env.DB, account.id)
        if (!request.headers.get('content-type')?.startsWith('application/json')) throw new TeamError(415, 'unsupported_type', '需要 JSON 请求')
        const bytes = await readBoundedBody(request.body, 2 * 1024 * 1024)
        if (!bytes) throw new TeamError(413, 'body_too_large', '请求超过 2 MiB')
        let body
        try { body = object(JSON.parse(new TextDecoder().decode(bytes))) }
        catch { throw new TeamError(422, 'invalid_input', 'JSON 格式错误') }
        if (request.method === 'POST' && path === '/api/admin/import/preview') return reply(parseImport(body.document))
        const expected = integer(body.expected_version)
        const catalog = await readCatalog(env.DB)
        if (expected !== catalog.version) throw new TeamError(409, 'version_conflict', '数据已更新，请刷新后重试')
        if (request.method === 'POST' && path === '/api/admin/import') {
          const { document } = parseImport(body.document)
          return reply(await commit(env.DB, expected, account, 'catalog.import', [
            env.DB.prepare('DELETE FROM bookmarks'), env.DB.prepare('DELETE FROM categories'),
            ...document.categories.map(row => insertCategory(env.DB, row, true)), ...document.apps.map(row => insertApp(env.DB, row, true)),
          ]))
        }
        if (request.method === 'POST' && path === '/api/admin/categories') {
          const category = categoryInput(body.category)
          validateRelations([...catalog.categories, { ...category, id: -1 }], catalog.apps)
          return reply(await commit(env.DB, expected, account, 'category.create', [insertCategory(env.DB, category)]))
        }
        if (request.method === 'POST' && path === '/api/admin/apps') {
          const app = appInput(body.app)
          validateRelations(catalog.categories, [...catalog.apps, { ...app, id: -1 }])
          return reply(await commit(env.DB, expected, account, 'app.create', [insertApp(env.DB, app)]))
        }
        const match = path.match(/^\/api\/admin\/(apps|categories)\/(\d+)$/)
        if (match && ['PUT', 'DELETE'].includes(request.method)) {
          const id = integer(Number(match[2]), 1)
          const isApp = match[1] === 'apps'
          if (!(isApp ? catalog.apps : catalog.categories).some(row => row.id === id)) throw new TeamError(404, 'not_found', '记录不存在')
          if (request.method === 'DELETE') {
            if (!isApp && (catalog.apps.some(row => row.category_id === id) || catalog.categories.some(row => row.parent_id === id))) {
              throw new TeamError(409, 'category_not_empty', '请先移出分类下的应用和子分类')
            }
            return reply(await commit(env.DB, expected, account, isApp ? 'app.delete' : 'category.delete', [env.DB.prepare(`DELETE FROM ${isApp ? 'bookmarks' : 'categories'} WHERE id=?`).bind(id)]))
          }
          if (isApp) {
            const app = appInput(body.app, id)
            validateRelations(catalog.categories, catalog.apps.map(row => row.id === id ? app : row))
            return reply(await commit(env.DB, expected, account, 'app.update', [updateApp(env.DB, app)]))
          }
          const category = categoryInput(body.category, id)
          validateRelations(catalog.categories.map(row => row.id === id ? category : row), catalog.apps)
          return reply(await commit(env.DB, expected, account, 'category.update', [updateCategory(env.DB, category)]))
        }
        if (request.method === 'POST' && path === '/api/admin/reorder') {
          if (!Array.isArray(body.apps) || !Array.isArray(body.categories) || body.apps.length > 1000 || body.categories.length > 200) invalid('排序必须包含完整的分类和应用集合')
          const appMoves = body.apps.map(object)
          const categoryMoves = body.categories.map(object)
          const complete = (rows: { id: number }[], moves: Record<string, unknown>[]) => moves.length === rows.length
            && new Set(moves.map(row => row.id)).size === rows.length && moves.every(move => rows.some(row => row.id === move.id))
          if (!complete(catalog.apps, appMoves) || !complete(catalog.categories, categoryMoves)) invalid('排序集合缺少记录、包含重复或未知 ID')
          const apps = appMoves.map((move, sort) => ({ ...catalog.apps.find(row => row.id === move.id)!, category_id: integer(move.category_id, 1), sort }))
          const categories = categoryMoves.map((move, sort) => ({ ...catalog.categories.find(row => row.id === move.id)!, parent_id: move.parent_id == null ? null : integer(move.parent_id, 1), sort }))
          validateRelations(categories, apps)
          const chunks = [
            ...buildColumnUpdateChunks('bookmarks', 'sort', apps.map(row => [row.id, row.sort])),
            ...buildColumnUpdateChunks('bookmarks', 'category_id', apps.map(row => [row.id, row.category_id])),
          ]
          return reply(await commit(env.DB, expected, account, 'catalog.reorder', [
            ...chunks.map(chunk => env.DB.prepare(chunk.sql).bind(...chunk.params)), ...categories.map(row => updateCategory(env.DB, row)),
          ]))
        }
      }
    }
    return reply(null, 404, 'not_found', '接口不存在')
  } catch (error) {
    if (error instanceof TeamError) {
      const response = reply(null, error.status, error.code, error.message)
      if (error.status === 429) response.headers.set('retry-after', '60')
      return response
    }
    return reply(null, 503, 'unavailable', '服务暂时不可用')
  }
}
