import type { RadarIssue, TeamApp, TeamBackup, TeamCategory } from '../../shared/team'
import { appInput, categoryInput, integer, object, radarInput, validateIssues, validateRelations } from './validation'
import { invalid } from './errors'

function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid('导入集合格式错误或超过上限')
  return value
}
export function parseImport(value: unknown): { document: TeamBackup; warnings: string[] } {
  const input = object(value)
  if (input.schema_version !== 1 && !(input.format === 'iteinav' && input.schema_version === 2)) invalid('不支持该导入版本')
  let categories: TeamCategory[] = []
  let apps: TeamApp[] = []
  let radar_issues: RadarIssue[] = []
  const warnings: string[] = []
  if (input.format === 'iteinav') {
    categories = list(input.categories, 200).map(value => { const row = object(value); return categoryInput(row, integer(row.id, 1)) })
    apps = list(input.apps, 1000).map(value => { const row = object(value); return appInput(row, integer(row.id, 1)) })
    if (input.schema_version === 2) radar_issues = list(input.radar_issues, 2000).map(value => { const row = object(value); return radarInput(row, integer(row.id, 1)) })
  } else if (input.format === 'navsphere') {
    const ids = new Set<string>()
    let omittedIcons = false
    const add = (value: unknown, parentId: number | null) => {
      const row = object(value)
      if (typeof row.id !== 'string' || !row.id || ids.has(row.id)) invalid('NavSphere 分类 ID 为空或重复')
      ids.add(row.id)
      const id = categories.length + 1
      categories.push(categoryInput({ title: row.title, parent_id: parentId, enabled: row.enabled, sort: categories.length, access: 'all' }, id))
      for (const value of list(row.items ?? [], 1000)) {
        const item = object(value)
        if (item.icon) omittedIcons = true
        apps.push(appInput({ title: item.title, description: item.description, url: item.href, category_id: id, enabled: item.enabled,
          sort: apps.length, access: 'all', auth_mode: 'separate', icon: '' }, apps.length + 1))
      }
      return id
    }
    for (const value of list(object(input.data).navigationItems, 200)) {
      const row = object(value)
      const id = add(row, null)
      for (const sub of list(row.subCategories ?? [], 200)) {
        if (object(sub).subCategories) invalid('NavSphere 分类最多两层')
        add(sub, id)
      }
    }
    if (omittedIcons) warnings.push('外部图标未导入，请重新上传受控图标')
    warnings.push('导入应用默认需要独立登录，请逐项确认身份接入方式和访问范围')
  } else invalid('未知导入格式')
  validateRelations(categories, apps)
  validateIssues(radar_issues)
  if (input.schema_version === 1) warnings.push('旧格式只替换分类和应用，保留当前行业雷达周刊')
  else warnings.push('版本 2 备份将同时替换分类、应用和行业雷达周刊')
  return { document: { format: 'iteinav', schema_version: input.schema_version, version: 0, categories, apps, radar_issues }, warnings }
}
