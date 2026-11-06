<script lang="ts">
  import { onMount, tick } from 'svelte'
  import IconMoon from '@tabler/icons-svelte/icons/moon'
  import IconSun from '@tabler/icons-svelte/icons/sun'
  import IconLogout from '@tabler/icons-svelte/icons/logout'
  import logo from '../../itei-design-system/assets/Logo/itei-logo.png'
  import type { VisibleCatalog } from '../../shared/team'
  import Navigation from './Navigation.svelte'
  import Admin from './Admin.svelte'
  import Welcome from './Welcome.svelte'
  import { api, ApiError, errorMessage } from './api'
  let me = $state<{ id: string; username: string; role: string; identity_url?: string } | null>(null)
  let catalog = $state<VisibleCatalog | null>(null)
  let page = $state('navigation'), error = $state(''), busy = $state(true), dark = $state(false)
  let welcome = $state(false), welcomeChecked = false
  const welcomeKey = 'iteinav-welcome-seen-at'
  const welcomeInterval = 7 * 24 * 60 * 60 * 1000
  function checkWelcome() {
    if (welcomeChecked) return
    welcomeChecked = true
    const now = Date.now()
    try {
      const seen = Number(localStorage.getItem(welcomeKey))
      if (seen > 0 && seen <= now && now - seen < welcomeInterval) return
      localStorage.setItem(welcomeKey, String(now))
    } catch { /* Storage restrictions must not prevent entering the workspace. */ }
    welcome = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  }
  async function closeWelcome() {
    welcome = false
    await tick()
    document.getElementById('main')?.focus()
  }
  async function refresh() {
    busy = true; error = ''
    try { me = await api('/api/me'); catalog = await api('/api/apps'); checkWelcome() }
    catch (cause) { me = null; catalog = null; welcome = false; page = 'navigation'; error = errorMessage(cause); if (cause instanceof ApiError && [401, 403].includes(cause.status)) error += '。请重新登录或联系管理员。' }
    finally { busy = false }
  }
  function toggleTheme() { dark = !dark; document.documentElement.dataset.theme = dark ? 'dark' : 'light'; try { localStorage.setItem('iteinav-theme', dark ? 'dark' : 'light') } catch {} }
  function logout() { me = null; catalog = null; location.assign('/logout') }
  onMount(() => {
    let saved: string | null = null
    try { saved = localStorage.getItem('iteinav-theme') } catch {}
    dark = saved ? saved === 'dark' : window.matchMedia('(prefers-color-scheme: dark)').matches
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    void refresh()
    const resume = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  })
</script>
<div inert={welcome}>
<a class="skip-link" href="#main">跳转到内容</a>
<header class="site-header"><a href="/" class="brand" aria-label="ITEINav 首页"><img src={logo} alt="ITEI" /><span>应用统一入口</span></a>
  <div class="header-actions">{#if me}<span class="user-name">{me.username} <small>{me.role === 'admin' ? '管理员' : '成员'}</small></span>{/if}<button aria-label={dark ? '切换浅色主题' : '切换深色主题'} onclick={toggleTheme}>{#if dark}<IconSun size={20} />{:else}<IconMoon size={20} />{/if}</button>{#if me}<button onclick={logout} aria-label="退出登录"><IconLogout size={20} /></button>{/if}</div>
</header>
<div class="page-shell">
  {#if me?.role === 'admin'}<nav class="top-nav" aria-label="工作空间"><button class:active={page === 'navigation'} onclick={() => { page = 'navigation'; void refresh() }}>应用导航</button><button class:active={page === 'admin'} onclick={() => page = 'admin'}>管理工作台</button>{#if me.identity_url}<a href={me.identity_url + '/admin.html'} target="_blank" rel="noopener noreferrer">成员管理 ↗</a>{/if}</nav>{/if}
  <main id="main" tabindex="-1">
    {#if error}<section class="empty"><h1>暂时无法访问</h1><p class="error" role="alert">{error}</p><button onclick={refresh}>重试</button><a class="button-link" href="/">重新登录</a></section>
    {:else if busy && !catalog}<p class="loading" role="status">正在加载工作空间…</p>
    {:else if me && catalog}{#if page === 'admin' && me.role === 'admin'}<Admin />{:else}<Navigation {catalog} />{/if}{/if}
  </main>
</div>
<footer class="site-footer"><span>机械工业仪器仪表综合技术经济研究所</span><span>ITEI · 团队应用导航</span></footer>
</div>
{#if welcome}<Welcome onclose={closeWelcome} />{/if}
