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
] }
it('browses root and child categories, searches tags, filters networks and opens the direct application URL', async () => {
  render(Navigation, { catalog })
  expect(screen.getByRole('link', { name: /研究助手/ }).getAttribute('href')).toBe('https://agent.example.com')
  expect(screen.getByText('需独立登录')).toBeTruthy()
  await fireEvent.error(screen.getByAltText(''))
  expect(screen.queryByAltText('')).toBeNull()
  expect(screen.getByRole('link', { name: /研究助手/ }).querySelector('.app-icon svg')).toBeTruthy()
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
