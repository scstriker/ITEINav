<script lang="ts">
  import IconApps from '@tabler/icons-svelte/icons/apps'
  let { src = '' }: { src?: string } = $props()
  let failed = $state(false)
  $effect(() => { src; failed = false })
</script>
<span class="app-icon" aria-hidden="true">
  {#if src && !failed}<img {src} alt="" width="28" height="28" onerror={() => failed = true} />{:else}<IconApps size={28} stroke={2} />{/if}
</span>
