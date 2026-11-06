import type { RadarIssue } from './team'

export const RADAR_TITLE = '国内医疗装备产业雷达'
export function issueLabel(issue: Pick<RadarIssue, 'year' | 'week'>): string {
  return `${issue.year} 年第 ${issue.week} 周`
}
export function matchesIssue(issue: RadarIssue, query: string): boolean {
  return `${RADAR_TITLE} 行业雷达 ${issueLabel(issue)}`.replace(/\s/g, '').includes(query.trim().replace(/\s/g, ''))
}
export function newestIssues(issues: RadarIssue[]): RadarIssue[] {
  return [...issues].sort((a, b) => b.year - a.year || b.week - a.week)
}
