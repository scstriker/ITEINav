export interface TeamAccount { id: string; username: string; email: string; role: 'admin' | 'user'; active: boolean }
export interface TeamCategory {
  id: number; parent_id: number | null; title: string; sort: number; enabled: boolean; access: 'all' | 'admin'
}
export interface TeamApp {
  id: number; category_id: number; title: string; url: string; description: string; tags: string[]; sort: number
  network_type: 'internal' | 'external'; enabled: boolean; access: 'all' | 'admin' | 'restricted'
  allowed_user_ids: string[]; auth_mode: 'oidc' | 'proxy' | 'separate'; source_url: string; deployment_notes: string; icon: string
}
export type VisibleApp = Omit<TeamApp, 'access' | 'allowed_user_ids' | 'source_url' | 'deployment_notes'>
export interface RadarIssue { id: number; year: number; week: number; url: string; enabled: boolean }
export interface TeamCatalog { version: number; categories: TeamCategory[]; apps: TeamApp[]; radar_issues: RadarIssue[] }
export interface VisibleCatalog { version: number; categories: TeamCategory[]; apps: VisibleApp[]; radar_issues: RadarIssue[] }
// A normalized version 1 import carries an empty radar list but must preserve existing issues.
export interface TeamBackup extends TeamCatalog { format: 'iteinav'; schema_version: 1 | 2 }
