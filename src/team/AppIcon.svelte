<script lang="ts">
  let { src = '', name = '' }: { src?: string; name?: string } = $props()
  let failed = $state(false)
  $effect(() => { src; failed = false })
  const initial = $derived(Array.from(name.trim())[0]?.toLocaleUpperCase() || '应')
</script>
<span class="app-icon" aria-hidden="true">
  {#if src && !failed}<img {src} alt="" width="48" height="48" onerror={() => failed = true} />{:else}<span>{initial}</span>{/if}
</span>
