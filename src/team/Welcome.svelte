<script lang="ts">
  import { onMount } from 'svelte'
  import logo from '../../itei-design-system/assets/Logo/itei-logo.png'
  let { onclose }: { onclose: () => void } = $props()
  let skip: HTMLButtonElement
  onMount(() => {
    skip.focus()
    const timer = window.setTimeout(onclose, 1200)
    return () => window.clearTimeout(timer)
  })
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') onclose(); if (event.key === 'Tab') { event.preventDefault(); skip.focus() } }} />

<div class="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title" tabindex="-1">
  <div class="welcome-curtain" aria-hidden="true"></div>
  <div class="welcome-copy">
    <img src={logo} alt="ITEI" width="128" height="58" />
    <p>机械工业仪器仪表综合技术经济研究所</p>
    <h1 id="welcome-title">欢迎进入工作空间</h1>
    <span class="welcome-rule" aria-hidden="true"></span>
    <span>应用统一入口</span>
  </div>
  <button class="welcome-skip" bind:this={skip} onclick={onclose}>直接进入</button>
</div>

<style>
  .welcome { position:fixed; inset:0; z-index:var(--z-modal); display:grid; place-items:center; overflow:hidden; background:var(--surface); animation:welcome-out 200ms 1000ms ease-out both; }
  .welcome-curtain { position:absolute; inset:0 -24px 0 0; background:var(--brand-navy); clip-path:polygon(0 0,100% 0,calc(100% - 24px) 100%,0 100%); animation:welcome-reveal 200ms ease-out both; }
  .welcome-copy { position:relative; display:flex; flex-direction:column; align-items:center; gap:16px; padding:32px; text-align:center; animation:welcome-copy 200ms 200ms ease-out both; }
  .welcome-copy img { object-fit:contain; background:#fff; padding:8px; }
  .welcome-copy p { font-size:13px; color:var(--ink-muted); margin:0; }
  .welcome-copy h1 { color:var(--brand-navy); font-family:var(--font-display); font-size:clamp(24px,5vw,40px); line-height:1.5; margin:0; }
  .welcome-copy>span:last-child { color:var(--ink-muted); font-size:14px; }
  .welcome-rule { height:2px; width:72px; background:var(--brand-sky); }
  .welcome-skip { position:absolute; bottom:max(32px,env(safe-area-inset-bottom)); right:32px; }
  @keyframes welcome-reveal { from { transform:translateX(0); } to { transform:translateX(-100%); } }
  @keyframes welcome-copy { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:translateY(0); } }
  @keyframes welcome-out { to { opacity:0; } }
  @media (prefers-reduced-motion:reduce) { .welcome,.welcome-curtain,.welcome-copy { animation:none; } .welcome-curtain { display:none; } }
</style>
