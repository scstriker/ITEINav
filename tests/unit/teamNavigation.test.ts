// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte'
import Navigation from '../../src/team/Navigation.svelte'
import type { VisibleCatalog } from '../../shared/team'

afterEach(cleanup)
const catalog: VisibleCatalog = { version: 1, categories: [
  { id: 1, parent_id: null, title: '工作协同', sort: 0, enabled: true, access: 'all' },
  { id: 2, parent_id: 1, title: '智能助手', sort: 1, enabled: true, access: 'all' },
  { id: 3, parent_id: null, title: '参考资料', sort: 2, enabled: true, access: 'all' },
], apps: [
  { id: 1, category_id: 2, title: '研究助手', url: 'https://agent.example.com', description: '整理研究材料', tags: ['科研'], sort: 0, enabled: true, network_type: 'internal', auth_mode: 'proxy', icon: '/api/icons/00000000-0000-0000-0000-000000000000' },
  { id: 2, category_id: 3, title: '文档站', url: 'https://docs.example.com', description: '使用指南', tags: [], sort: 1, enabled: true, network_type: 'external', auth_mode: 'separate', icon: '' },
], radar_issues: [
  { id: 1, year: 2026, week: 45, url: 'https://news.example.com/45', enabled: true },
  { id: 2, year: 2027, week: 1, url: 'https://news.example.com/2027/1', enabled: true },
] }
it('browses root and child categories, searches tags, filters networks and opens the direct application URL', async () => {
  render(Navigation, { catalog })
  expect(screen.getByRole('link', { name: /研究助手/ }).getAttribute('href')).toBe('https://agent.example.com')
  expect(screen.queryByText('需独立登录')).toBeNull()
  expect(screen.queryByText('整理研究材料')).toBeNull()
  await fireEvent.error(screen.getByAltText(''))
  expect(screen.queryByAltText('')).toBeNull()
  expect(screen.getByRole('link', { name: /研究助手/ }).querySelector('.app-icon')?.textContent).toContain('研')
  await fireEvent.click(screen.getByRole('button', { name: /工作协同/ }))
  expect(screen.queryByRole('link', { name: /文档站/ })).toBeNull()
  await fireEvent.click(screen.getByRole('button', { name: '全部应用' }))
  await fireEvent.input(screen.getByLabelText('搜索应用'), { target: { value: '科研' } })
  expect(screen.getByRole('link', { name: /研究助手/ })).toBeTruthy()
  expect(screen.queryByRole('link', { name: /文档站/ })).toBeNull()
  await fireEvent.input(screen.getByLabelText('搜索应用'), { target: { value: '' } })
  await fireEvent.change(screen.getByLabelText('网络类型'), { target: { value: 'external' } })
  expect(screen.queryByRole('link', { name: /研究助手/ })).toBeNull()
  expect(screen.getByRole('link', { name: /文档站/ })).toBeTruthy()
})

it('shows every application beyond nine and opens weekly web editions in descending order', async () => {
  const many = { ...catalog, apps: Array.from({ length: 12 }, (_, i) => ({ ...catalog.apps[0], id: i + 1, title: `应用 ${i + 1}` })) }
  render(Navigation, { catalog: many })
  expect(screen.getAllByRole('link')).toHaveLength(12)
  await fireEvent.input(screen.getByLabelText('搜索应用'), { target: { value: '科研' } })
  await fireEvent.click(screen.getByRole('button', { name: /行业雷达/ }))
  expect(screen.queryByLabelText('网络类型')).toBeNull()
  expect(screen.getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(['https://news.example.com/2027/1', 'https://news.example.com/45'])
  const issue = screen.getByRole('link', { name: /2026 年第 45 周/ })
  expect(issue.getAttribute('target')).toBe('_blank')
  await fireEvent.input(screen.getByLabelText('搜索周刊'), { target: { value: '2026年第45周' } })
  expect(screen.getAllByRole('link')).toHaveLength(1)
  await fireEvent.input(screen.getByLabelText('搜索周刊'), { target: { value: '不存在' } })
  expect(screen.getByText('没有匹配的周刊')).toBeTruthy()
  await fireEvent.click(screen.getByRole('button', { name: '清除搜索' }))
  expect(screen.getAllByRole('link')).toHaveLength(2)
  await fireEvent.click(screen.getByRole('button', { name: '全部应用' }))
  expect((screen.getByLabelText('搜索应用') as HTMLInputElement).value).toBe('科研')
})
