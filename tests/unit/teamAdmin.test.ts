// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import Admin from '../../src/team/Admin.svelte'
const catalog = { version: 7, categories: [{ id: 1, title: '工具', parent_id: null, sort: 0, enabled: true, access: 'all' }], apps: [
  { id: 1, category_id: 1, title: '原应用', url: 'https://app.example.com', description: '', tags: [], sort: 0, network_type: 'external', enabled: true, access: 'all', allowed_user_ids: [], auth_mode: 'separate', source_url: '', deployment_notes: '', icon: '' },
], radar_issues: [] }
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
it('retains an edit after a version conflict and requires a fresh catalog before another save', async () => {
  const calls: { url: string; body?: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    calls.push({ url, body: options?.body ? JSON.parse(String(options.body)) : undefined })
    if (options?.body) return Response.json({ code: 'version_conflict', msg: '数据已更新，请刷新后重试', data: null }, { status: 409 })
    return Response.json({ code: 0, data: url.endsWith('/members') ? [] : catalog })
  }))
  render(Admin)
  await fireEvent.click(await screen.findByRole('button', { name: '编辑原应用' }))
  await fireEvent.input(screen.getByLabelText('应用名称'), { target: { value: '我的修改' } })
  await fireEvent.click(screen.getByRole('button', { name: '保存应用' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(/数据已更新/)
  expect((screen.getByLabelText('应用名称') as HTMLInputElement).value).toBe('我的修改')
  expect(screen.getByRole('button', { name: '保存应用' }).hasAttribute('disabled')).toBe(true)
  await fireEvent.click(screen.getByRole('button', { name: '重新载入数据' }))
  await waitFor(() => expect(calls.filter(call => call.url.endsWith('/catalog')).length).toBe(2))
  expect(calls.find(call => call.body)?.body).toMatchObject({ expected_version: 7, app: { title: '我的修改' } })
})
it('restores the displayed order when an optimistic move fails', async () => {
  const data = { ...catalog, apps: [...catalog.apps, { ...catalog.apps[0], id: 2, title: '第二个应用' }] }
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.body) return Response.json({ code: 'unavailable', msg: '服务暂时不可用' }, { status: 503 })
    return Response.json({ code: 0, data: url.endsWith('/members') ? [] : data })
  }))
  render(Admin)
  await fireEvent.click(await screen.findByRole('button', { name: '下移原应用' }))
  expect((await screen.findByRole('alert')).textContent).toContain('服务暂时不可用')
  const editButtons = screen.getAllByRole('button', { name: /^编辑/ })
  expect(editButtons.map(button => button.getAttribute('aria-label'))).toEqual(['编辑原应用', '编辑第二个应用'])
})

it('previews a weekly cover and saves the manually entered edition and web address', async () => {
  const writes: { url: string; body: Record<string, unknown> }[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, options?: RequestInit) => {
    if (options?.body) {
      writes.push({ url, body: JSON.parse(String(options.body)) })
      return Response.json({ code: 0, data: { version: 8, id: 1 } })
    }
    return Response.json({ code: 0, data: url.endsWith('/members') ? [] : catalog })
  }))
  render(Admin)
  await screen.findByRole('button', { name: '编辑原应用' })
  await fireEvent.click(screen.getByRole('button', { name: '行业雷达' }))
  await fireEvent.click(screen.getByRole('button', { name: '新建周刊' }))
  await fireEvent.input(screen.getByLabelText('年份'), { target: { value: '2026' } })
  await fireEvent.input(screen.getByLabelText('周次'), { target: { value: '45' } })
  await fireEvent.input(screen.getByLabelText('周刊网页地址'), { target: { value: 'https://news.example.com/45' } })
  expect(screen.getByText('封面预览')).toBeTruthy()
  expect(screen.getByText('45')).toBeTruthy()
  await fireEvent.click(screen.getByRole('button', { name: '保存周刊' }))
  await screen.findByRole('status')
  expect(writes).toEqual([{ url: '/api/admin/radar-issues', body: { expected_version: 7, issue: { id: 0, year: 2026, week: 45, url: 'https://news.example.com/45', enabled: true } } }])
})
