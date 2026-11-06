import type { RadarIssue, TeamAccount, TeamApp, TeamCatalog, TeamCategory, VisibleCatalog } from '../../shared/team'
import { matchesIssue } from '../../shared/radar'
import { TeamError } from './errors'

export async function readCatalog(db: D1Database): Promise<TeamCatalog> {
  const rows = await db.batch<Record<string, unknown>>([
    db.prepare('SELECT version FROM team_meta WHERE id = 1'),
    db.prepare('SELECT id, parent_id, title, sort, enabled, access FROM categories ORDER BY sort, id'),
    db.prepare('SELECT id, category_id, title, url, description, tags, sort, network_type, enabled, access, allowed_user_ids, auth_mode, source_url, deployment_notes, icon FROM bookmarks ORDER BY sort, id'),
    db.prepare('SELECT id, year, week, url, enabled FROM radar_issues ORDER BY year DESC, week DESC'),
  ])
  return { version: Number(rows[0].results[0].version),
    categories: rows[1].results.map(row => ({ ...row, enabled: !!row.enabled })) as TeamCategory[],
    apps: rows[2].results.map(row => ({ ...row, description: row.description ?? '', icon: String(row.icon).startsWith('/api/icons/') ? row.icon : '',
      tags: JSON.parse(String(row.tags)), allowed_user_ids: JSON.parse(String(row.allowed_user_ids)), enabled: !!row.enabled })) as TeamApp[],
    radar_issues: rows[3].results.map(row => ({ ...row, enabled: !!row.enabled })) as RadarIssue[] }
}
export function visibleCatalog(catalog: TeamCatalog, user: TeamAccount, query = ''): VisibleCatalog {
  const byId = new Map(catalog.categories.map(row => [row.id, row]))
  const categoryAllowed = (category: TeamCategory): boolean => category.enabled && (user.role === 'admin' || category.access === 'all')
    && (category.parent_id === null || !!byId.get(category.parent_id) && categoryAllowed(byId.get(category.parent_id)!))
  const categories = catalog.categories.filter(categoryAllowed)
  const ids = new Set(categories.map(row => row.id))
  const apps = catalog.apps.filter(row => row.enabled && ids.has(row.category_id)
    && (user.role === 'admin' || row.access === 'all' || row.access === 'restricted' && row.allowed_user_ids.includes(user.id))
    && `${row.title} ${row.description} ${row.tags.join(' ')}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()))
    .map(({ access: _access, allowed_user_ids: _users, source_url: _source, deployment_notes: _notes, ...row }) => row)
  return { version: catalog.version, categories, apps, radar_issues: catalog.radar_issues.filter(row => row.enabled && matchesIssue(row, query)) }
}
export async function commit(db: D1Database, expected: number, user: TeamAccount, action: string, statements: D1PreparedStatement[], requestId?: string) {
  const id = requestId ?? crypto.randomUUID()
  try {
    const results = await db.batch<{ id?: number }>([
      db.prepare('INSERT INTO team_write_guard(id, valid) VALUES (?, (SELECT version = ? FROM team_meta WHERE id = 1))').bind(id, expected),
      ...statements,
      db.prepare('UPDATE team_meta SET version = version + 1 WHERE id = 1'),
      db.prepare('INSERT INTO team_audit(id, actor_id, action, version, created_at) VALUES (?, ?, ?, ?, ?)').bind(id, user.id, action, expected + 1, Date.now()),
      db.prepare('DELETE FROM team_write_guard WHERE id = ?').bind(id),
    ])
    return { version: expected + 1, id: results[1]?.results?.[0]?.id as number | undefined }
  } catch (error) {
    if (String(error).includes('team_version_match')) throw new TeamError(409, 'version_conflict', '数据已被其他管理员修改，请刷新后重试')
    throw error
  }
}
export function insertCategory(db: D1Database, row: TeamCategory, preserveId = false) {
  return db.prepare(`INSERT INTO categories (${preserveId ? 'id,' : ''}parent_id,title,sort,enabled,access,is_private,created_at) VALUES (${preserveId ? '?,' : ''}?,?,?,?,?,?,?) RETURNING id`)
    .bind(...(preserveId ? [row.id] : []), row.parent_id, row.title, row.sort, Number(row.enabled), row.access, 1, Date.now())
}
export function insertApp(db: D1Database, row: TeamApp, preserveId = false) {
  return db.prepare(`INSERT INTO bookmarks (${preserveId ? 'id,' : ''}category_id,title,url,description,tags,sort,network_type,enabled,access,allowed_user_ids,auth_mode,source_url,deployment_notes,icon,is_private,created_at) VALUES (${preserveId ? '?,' : ''}?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`)
    .bind(...(preserveId ? [row.id] : []), row.category_id, row.title, row.url, row.description, JSON.stringify(row.tags), row.sort, row.network_type, Number(row.enabled), row.access, JSON.stringify(row.allowed_user_ids), row.auth_mode, row.source_url, row.deployment_notes, row.icon, 1, Date.now())
}
export function updateApp(db: D1Database, row: TeamApp) {
  return db.prepare('UPDATE bookmarks SET category_id=?,title=?,url=?,description=?,tags=?,sort=?,network_type=?,enabled=?,access=?,allowed_user_ids=?,auth_mode=?,source_url=?,deployment_notes=?,icon=? WHERE id=?')
    .bind(row.category_id, row.title, row.url, row.description, JSON.stringify(row.tags), row.sort, row.network_type, Number(row.enabled), row.access, JSON.stringify(row.allowed_user_ids), row.auth_mode, row.source_url, row.deployment_notes, row.icon, row.id)
}
export function updateCategory(db: D1Database, row: TeamCategory) {
  return db.prepare('UPDATE categories SET parent_id=?,title=?,sort=?,enabled=?,access=? WHERE id=?')
    .bind(row.parent_id, row.title, row.sort, Number(row.enabled), row.access, row.id)
}
export function insertIssue(db: D1Database, row: RadarIssue, preserveId = false) {
  return db.prepare(`INSERT INTO radar_issues (${preserveId ? 'id,' : ''}year,week,url,enabled) VALUES (${preserveId ? '?,' : ''}?,?,?,?) RETURNING id`)
    .bind(...(preserveId ? [row.id] : []), row.year, row.week, row.url, Number(row.enabled))
}
export function updateIssue(db: D1Database, row: RadarIssue) {
  return db.prepare('UPDATE radar_issues SET year=?,week=?,url=?,enabled=? WHERE id=?')
    .bind(row.year, row.week, row.url, Number(row.enabled), row.id)
}
export async function limitWrites(db: D1Database, actorId: string, bucket = 'write', limit = 30) {
  const now = Date.now()
  const rows = await db.batch<{ count: number }>([
    db.prepare('DELETE FROM team_rate_limits WHERE reset_at <= ?').bind(now),
    db.prepare('INSERT INTO team_rate_limits(key,count,reset_at) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1 RETURNING count')
      .bind(`${bucket}:${actorId}`, now + 60_000),
  ])
  if (rows[1].results[0].count > limit) throw new TeamError(429, 'rate_limited', '操作过于频繁，请稍后重试')
}
