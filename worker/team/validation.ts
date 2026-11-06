import type { RadarIssue, TeamApp, TeamCategory } from '../../shared/team'
import { validateCategoryHierarchy } from '../../shared/categoryHierarchy'
import { isAllowedBookmarkUrl } from '../../shared/urlPolicy'
import { invalid } from './errors'

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid('需要 JSON 对象')
  return value as Record<string, unknown>
}
export function integer(value: unknown, min = 0): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > 2147483647) invalid('数值超出有效范围')
  return value
}
function text(value: unknown, max: number, fallback?: string): string {
  if (value === undefined && fallback !== undefined) return fallback
  if (typeof value !== 'string' || value.length > max) invalid(`文字长度不能超过 ${max}`)
  return value.trim()
}
function choice<T extends string>(value: unknown, choices: readonly T[], fallback: T): T {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !choices.includes(value as T)) invalid('选项无效')
  return value as T
}
function boolean(value: unknown, fallback: boolean): boolean {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') invalid('启用状态必须是布尔值')
  return value
}
function strings(value: unknown, count: number, length: number): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > count) invalid('列表超出上限')
  const result = value.map(item => text(item, length))
  if (result.some(item => !item) || new Set(result).size !== result.length) invalid('列表包含空值或重复值')
  return result
}
export function entryURL(value: unknown): string {
  const raw = text(value, 2048)
  if (!isAllowedBookmarkUrl(raw)) invalid('应用入口必须是 HTTPS 域名')
  const url = new URL(raw)
  // Public entry points must be named hosts. Origin IP/ports belong in the admin-only source_url.
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)
    || /(?:^|\.)(?:localhost|local|internal|lan|home|test|invalid)$/i.test(url.hostname)) invalid('应用入口必须是无端口、无凭据的 HTTPS 域名')
  return raw
}
export function categoryInput(value: unknown, id = 0): TeamCategory {
  const row = object(value)
  const title = text(row.title, 80)
  if (!title) invalid('分类名称不能为空')
  return { id, title, parent_id: row.parent_id == null ? null : integer(row.parent_id, 1), sort: integer(row.sort ?? 0), enabled: boolean(row.enabled, true), access: choice(row.access, ['all', 'admin'], 'all') }
}
export function appInput(value: unknown, id = 0): TeamApp {
  const row = object(value)
  const title = text(row.title, 120)
  if (!title) invalid('应用名称不能为空')
  const source = text(row.source_url, 2048, '')
  if (source && (!isAllowedBookmarkUrl(source) || new URL(source).username || new URL(source).password)) invalid('源站需使用 HTTP(S)，不能包含凭据')
  const icon = text(row.icon, 160, '')
  if (icon && !/^\/api\/icons\/[a-f0-9-]{36}$/.test(icon)) invalid('请上传受控图标')
  const access = choice(row.access, ['all', 'admin', 'restricted'], 'all')
  const enabled = boolean(row.enabled, true)
  const allowed = strings(row.allowed_user_ids, 100, 128)
  if (access === 'restricted' && !allowed.length) invalid('指定成员范围不能为空')
  let url: string
  if (!enabled && access === 'admin') {
    // Preserve historical origin URLs in disabled administrator records so a migration backup can be restored.
    url = text(row.url, 2048)
    if (!isAllowedBookmarkUrl(url) || new URL(url).username || new URL(url).password) invalid('停用记录的地址必须是无凭据的 HTTP(S) 地址')
  } else url = entryURL(row.url)
  return { id, title, category_id: integer(row.category_id, 1), url, description: text(row.description, 2000, ''),
    tags: strings(row.tags, 20, 40), sort: integer(row.sort ?? 0), network_type: choice(row.network_type, ['internal', 'external'], 'external'),
    enabled, access, allowed_user_ids: access === 'restricted' ? allowed : [],
    auth_mode: choice(row.auth_mode, ['oidc', 'proxy', 'separate'], 'separate'), source_url: source, deployment_notes: text(row.deployment_notes, 4000, ''), icon }
}
export function validateRelations(categories: TeamCategory[], apps: TeamApp[]) {
  if (categories.length > 200 || apps.length > 1000) invalid('最多支持 200 个分类和 1000 个应用')
  const error = validateCategoryHierarchy(categories)
  if (error) invalid(error)
  const ids = new Set(categories.map(row => row.id))
  if (new Set(apps.map(row => row.id)).size !== apps.length || apps.some(row => !ids.has(row.category_id))) invalid('应用 ID 重复或分类不存在')
}
export function radarInput(value: unknown, id = 0): RadarIssue {
  const row = object(value)
  const year = integer(row.year, 1000), week = integer(row.week, 1)
  if (year > 9999 || week > 53) invalid('年份须为四位数字，周次须为 1–53')
  return { id, year, week, url: entryURL(row.url), enabled: boolean(row.enabled, true) }
}
export function validateIssues(issues: RadarIssue[]) {
  if (issues.length > 2000) invalid('最多支持 2000 期周刊')
  if (new Set(issues.map(row => row.id)).size !== issues.length) invalid('周刊 ID 重复')
  if (new Set(issues.map(row => `${row.year}-${row.week}`)).size !== issues.length) invalid('同一年、同一周只能有一期周刊')
}
