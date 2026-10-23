<script lang="ts">
  import IconArrowUpRight from '@tabler/icons-svelte/icons/arrow-up-right'
  import IconSearch from '@tabler/icons-svelte/icons/search'
  import { buildCategoryForest, getCategoryPathMap } from '../../shared/categoryHierarchy'
  import type { VisibleCatalog } from '../../shared/team'
  import AppIcon from './AppIcon.svelte'
  let { catalog }: { catalog: VisibleCatalog } = $props()
  let selected = $state<number | null>(null)
  let search = $state('')
  let network = $state('all')
  const forest = $derived(buildCategoryForest(catalog.categories))
  const paths = $derived(getCategoryPathMap(catalog.categories))
  const shown = $derived(catalog.apps.filter(app => {
    const category = catalog.categories.find(item => item.id === app.category_id)
    return (selected === null || app.category_id === selected || category?.parent_id === selected)
      && (network === 'all' || app.network_type === network)
      && `${app.title} ${app.description} ${app.tags.join(' ')}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  }))
  const modes = { oidc: '统一登录', proxy: '可信代理登录', separate: '需独立登录' }
</script>
<section class="intro">
  <div><p class="eyebrow">ITEINav / 团队工作空间</p><h1>应用导航</h1><p class="muted">从这里，进入你的日常工作。</p></div>
  <div class="catalog-total"><strong>{catalog.apps.length.toString().padStart(2, '0')}</strong><span>可用应用</span></div>
</section>
<div class="navigation-layout">
  <aside class="category-panel" aria-label="应用分类">
    <p class="label">目录 / CATEGORIES</p>
    <button aria-label="全部应用" class:active={selected === null} onclick={() => selected = null}>全部应用 <span>{catalog.apps.length}</span></button>
    {#each forest as root, i (root.id)}
      <button class:active={selected === root.id} onclick={() => selected = root.id}><span class="category-number">{String(i + 1).padStart(2, '0')}</span>{root.title}</button>
      {#each root.children as child (child.id)}<button class="subcategory" class:active={selected === child.id} onclick={() => selected = child.id}>{child.title}</button>{/each}
    {/each}
  </aside>
  <div class="catalog-content">
    <div class="search-bar">
      <label class="search-field"><span class="sr-only">搜索应用</span><IconSearch size={20} /><input type="search" bind:value={search} placeholder="搜索名称、描述或标签" /></label>
      <label class="network-field"><span class="sr-only">网络类型</span><select bind:value={network}><option value="all">全部网络</option><option value="internal">内网应用</option><option value="external">外网应用</option></select></label>
    </div>
    <div class="section-heading"><h2>一、{selected === null ? '全部应用' : paths.get(selected)}</h2><span class="muted">{shown.length} 个结果</span></div>
    {#if shown.length === 0}<div class="empty"><IconSearch size={32} /><h3>没有匹配的应用</h3><p>试试其他关键词或分类。</p><button onclick={() => { search = ''; selected = null; network = 'all' }}>重置筛选</button></div>{:else}
      <div class="app-grid">
        {#each shown as app (app.id)}
          <a class="app-card" href={app.url} target="_blank" rel="noopener noreferrer">
            <div class="card-heading"><AppIcon src={app.icon} /><span class="badge">{app.network_type === 'internal' ? '内网' : '外网'}</span><IconArrowUpRight size={18} /></div>
            <h3>{app.title}</h3><p class="app-description">{app.description || '暂无应用说明'}</p>
            <div class="tags">{#each app.tags as tag}<span>{tag}</span>{/each}</div>
            <div class="card-footer"><span>{paths.get(app.category_id)}</span><span>{modes[app.auth_mode]}</span></div>
          </a>
        {/each}
      </div>
    {/if}
  </div>
</div>
