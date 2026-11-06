// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/svelte'
import App from '../../src/team/App.svelte'

const key = 'iteinav-welcome-seen-at'
const week = 7 * 24 * 60 * 60 * 1000
beforeEach(() => {
  localStorage.clear()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue()
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {})
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
  vi.stubGlobal('fetch', vi.fn(async (path: string) => Response.json({ data: path === '/api/me'
    ? { id: 'member-1', username: 'member', role: 'member' }
    : { version: 1, categories: [], apps: [], radar_issues: [] } })))
})
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('welcomes a successful first visit, allows skipping and suppresses refreshes for seven days without extending the deadline', async () => {
  render(App)
  const skip = await screen.findByRole('button', { name: '直接进入' })
  expect(document.activeElement).toBe(skip)
  const firstSeen = localStorage.getItem(key)
  expect(Number(firstSeen)).toBeGreaterThan(0)
  await fireEvent.click(skip)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement?.id).toBe('main')
  cleanup()
  localStorage.setItem(key, String(Date.now() - week + 60_000))
  const previous = localStorage.getItem(key)
  render(App)
  await screen.findByRole('button', { name: '全部应用' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(key)).toBe(previous)
  cleanup()
  localStorage.setItem(key, String(Date.now() - week - 1))
  render(App)
  await screen.findByRole('dialog', { name: '欢迎进入工作空间' })
  await fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('does not consume the first welcome when authentication fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ code: 'session_required', msg: '登录已过期' }, { status: 401 })))
  render(App)
  await screen.findByRole('heading', { name: '暂时无法访问' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(localStorage.getItem(key)).toBeNull()
})

it('enters directly when reduced motion is requested', async () => {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: query.includes('reduced-motion') })))
  render(App)
  await screen.findByRole('button', { name: '全部应用' })
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps the workspace usable when browser storage is unavailable', async () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Unavailable', 'SecurityError') })
  render(App)
  await fireEvent.click(await screen.findByRole('button', { name: '直接进入' }))
  expect(screen.getByRole('button', { name: '全部应用' })).toBeTruthy()
})

it.each(['ended', 'error'])('enters the workspace when the welcome video emits %s', async event => {
  const { container } = render(App)
  await screen.findByRole('dialog')
  const video = container.querySelector('video')!
  await fireEvent(video, new Event(event))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.activeElement?.id).toBe('main')
  expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
})

it('enters directly if the browser blocks video playback', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new DOMException('Blocked', 'NotAllowedError'))
  render(App)
  await screen.findByRole('button', { name: '全部应用' })
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
})

it('stops waiting for a stalled welcome video after ten seconds', async () => {
  render(App)
  await screen.findByRole('dialog')
  cleanup()
  localStorage.clear()
  vi.useFakeTimers()
  render(App)
  await vi.advanceTimersByTimeAsync(10000)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.getByRole('button', { name: '全部应用' })).toBeTruthy()
})
