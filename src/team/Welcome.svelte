<script lang="ts">
  import { onMount } from 'svelte'
  import welcomeVideo from './assets/welcome.mp4'
  let { onclose }: { onclose: () => void } = $props()
  let skip: HTMLButtonElement
  let video: HTMLVideoElement
  let finished = false
  function finish() {
    if (finished) return
    finished = true
    onclose()
  }
  onMount(() => {
    skip.focus()
    const timer = window.setTimeout(finish, 10000)
    void video.play().catch(finish)
    return () => {
      finished = true
      window.clearTimeout(timer)
      video.pause()
      video.removeAttribute('src')
      video.load()
    }
  })
</script>

<svelte:window onkeydown={(event) => { if (event.key === 'Escape') finish(); if (event.key === 'Tab') { event.preventDefault(); skip.focus() } }} />

<div class="welcome" role="dialog" aria-modal="true" aria-labelledby="welcome-title" tabindex="-1">
  <h1 id="welcome-title" class="sr-only">欢迎进入工作空间</h1>
  <video bind:this={video} class="welcome-video" src={welcomeVideo} autoplay muted playsinline preload="auto" onended={finish} onerror={finish} aria-hidden="true"></video>
  <button class="welcome-skip" bind:this={skip} onclick={finish}>直接进入</button>
</div>

<style>
  .welcome { position:fixed; inset:0; z-index:var(--z-modal); display:grid; place-items:center; overflow:hidden; background:var(--surface); }
  .welcome-video { width:100%; height:100%; min-height:0; object-fit:contain; }
  .welcome-skip { position:absolute; bottom:max(32px,env(safe-area-inset-bottom)); right:32px; }
</style>
