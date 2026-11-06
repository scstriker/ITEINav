// Run against the isolated `npm run preview:team` fixture, never a production origin.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { createServer } from 'node:net'
import { CdpSession } from './lib/cdpSession.mjs'

const portServer = createServer().listen(0, '127.0.0.1')
await new Promise(resolve => portServer.once('listening', resolve))
const port = portServer.address().port
await new Promise(resolve => portServer.close(resolve))
const browser = new CdpSession({ chromeExe: process.env.CHROME_EXE ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  debugPort: port, userDataDir: resolve(tmpdir(), `cf-navs-chrome-profile-radar-${port}`), headless: true })
const evidence = resolve('.wrangler/radar-browser')
async function waitFor(fn) {
  for (let i = 0; i < 60; i++) { if (await browser.call(fn)) return; await new Promise(resolve => setTimeout(resolve, 150)) }
  throw new Error('Expected page state did not appear')
}
async function click(text) {
  const point = await browser.call(text => {
    const element = [...document.querySelectorAll('button')].find(node => node.textContent.trim() === text)
    if (!element) throw new Error(`Button missing: ${text}`)
    element.scrollIntoView({ block: 'center' })
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x: x + width / 2, y: y + height / 2 }
  }, text)
  await browser.mouse(point.x, point.y)
}
async function fill(label, value) {
  await browser.call((label, value) => {
    const container = [...document.querySelectorAll('label')].find(node => node.textContent.trim() === label)
    const input = container?.querySelector('input')
    if (!input) throw new Error(`Input missing: ${label}`)
    input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }))
  }, label, value)
}
try {
  await mkdir(evidence, { recursive: true })
  await browser.start(); await browser.attach()
  await browser.navigate('http://localhost:8790/__local')
  await click('进入工作空间')
  await waitFor(() => document.querySelectorAll('.app-card').length === 12)
  const layouts = []
  for (const width of [1440, 768, 390, 320]) {
    await browser.setViewport({ width, height: 1000, mobile: width < 500, scale: 1 })
    for (const theme of ['light', 'dark']) {
      await browser.call(theme => { document.documentElement.dataset.theme = theme }, theme)
      for (const section of ['apps', 'radar']) {
        await browser.call(section => {
          const selector = section === 'radar' ? '.radar-nav' : 'button[aria-label="全部应用"]'
          document.querySelector(selector).click()
        }, section)
        await waitFor(() => !!document.querySelector('.app-grid,.radar-grid'))
        const layout = await browser.call(() => {
          const grid = document.querySelector('.app-grid,.radar-grid')
          return { columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
            overflow: document.documentElement.scrollWidth > innerWidth, count: grid.children.length,
            clipped: [...document.querySelectorAll('.radar-paper')].some(node => node.scrollHeight > node.clientHeight + 1) }
        })
        assert.equal(layout.columns, 3, `${width}/${theme}/${section}: three columns`)
        assert.equal(layout.overflow, false, `${width}/${theme}/${section}: no horizontal overflow`)
        assert.equal(layout.clipped, false, `${width}/${theme}/${section}: cover fits`)
        assert.equal(layout.count, section === 'apps' ? 12 : 4)
        layouts.push({ width, theme, section, ...layout })
        await writeFile(resolve(evidence, `${section}-${width}-${theme}.png`), Buffer.from(await browser.screenshotBase64({ fullPage: true }), 'base64'))
      }
    }
  }
  await browser.setViewport({ width: 1440, height: 1000, scale: 1 })
  await browser.call(() => { document.documentElement.dataset.theme = 'light' })
  await click('管理工作台'); await waitFor(() => !!document.querySelector('.tabs'))
  await click('行业雷达'); await waitFor(() => document.querySelectorAll('.radar-admin-row').length === 4)
  await click('新建周刊')
  await fill('年份', '2028'); await fill('周次', '2'); await fill('周刊网页地址', 'https://news.example.com/2028/2')
  await writeFile(resolve(evidence, 'admin-preview.png'), Buffer.from(await browser.screenshotBase64({ fullPage: true }), 'base64'))
  await click('保存周刊'); await waitFor(() => document.querySelectorAll('.radar-admin-row').length === 5)
  await browser.call(() => document.querySelector('[aria-label="停用2028 年第 2 周"]').click())
  await waitFor(() => !!document.querySelector('[aria-label="启用2028 年第 2 周"]'))
  await browser.call(() => document.querySelector('[aria-label="删除2028 年第 2 周"]').click())
  await click('确认删除'); await waitFor(() => document.querySelectorAll('.radar-admin-row').length === 4)
  await click('应用导航'); await waitFor(() => !!document.querySelector('.app-card'))
  await browser.call(() => document.querySelector('.app-card').focus())
  await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  await browser.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 })
  const focus = await browser.call(() => ({ visible: document.activeElement.matches(':focus-visible'), width: getComputedStyle(document.activeElement).outlineWidth }))
  assert.deepEqual(focus, { visible: true, width: '2px' })
  assert.equal(browser.pageExceptions.length, 0)
  await writeFile(resolve(evidence, 'result.json'), JSON.stringify({ layouts, focus, exceptions: browser.pageExceptions }, null, 2))
  console.log('PASS: 16 three-column theme/viewport checks, twelve apps, four editions, weekly create/disable/delete, preview and keyboard focus.')
} finally { await browser.cleanup() }
