<script lang="ts">
  import IconSearch from '@tabler/icons-svelte/icons/search'
  import { buildCategoryForest, getCategoryPathMap } from '../../shared/categoryHierarchy'
  import type { VisibleCatalog } from '../../shared/team'
  import AppIcon from './AppIcon.svelte'
  import RadarCover from './RadarCover.svelte'
  import { issueLabel, matchesIssue, newestIssues, RADAR_TITLE } from '../../shared/radar'
  let { catalog }: { catalog: VisibleCatalog } = $props()
  let selected = $state<number | 'radar' | null>(null)
  let search = $state(''), radarSearch = $state('')
  let network = $state('all')
  const forest = $derived(buildCategoryForest(catalog.categories))
  const paths = $derived(getCategoryPathMap(catalog.categories))
  const shown = $derived(catalog.apps.filter(app => {
    const category = catalog.categories.find(item => item.id === app.category_id)
    return (selected === null || app.category_id === selected || category?.parent_id === selected)
      && (network === 'all' || app.network_type === network)
      && `${app.title} ${app.description} ${app.tags.join(' ')}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())
  }))
  const issues = $derived(newestIssues(catalog.radar_issues.filter(issue => issue.enabled && matchesIssue(issue, radarSearch))))
</script>
<div class="navigation-layout">
  <aside class="category-panel" aria-label="应用分类">
    <p class="label">目录 / CATEGORIES</p>
    <button aria-label="全部应用" class:active={selected === null} onclick={() => selected = null}>全部应用 <span>{catalog.apps.length}</span></button>
    {#each forest as root, i (root.id)}
      <button class:active={selected === root.id} onclick={() => selected = root.id}><span class="category-number">{String(i + 1).padStart(2, '0')}</span>{root.title}</button>
      {#each root.children as child (child.id)}<button class="subcategory" class:active={selected === child.id} onclick={() => selected = child.id}>{child.title}</button>{/each}
    {/each}
    <button class="radar-nav" class:active={selected === 'radar'} onclick={() => selected = 'radar'}><span class="category-number">{String(forest.length + 1).padStart(2, '0')}</span>行业雷达</button>
  </aside>
  <div class="catalog-content">
    <div class="search-bar">
      {#if selected === 'radar'}
        <label class="search-field"><span class="sr-only">搜索周刊</span><IconSearch size={20} /><input type="search" bind:value={radarSearch} placeholder="搜索刊名、年份或周次" /></label>
      {:else}
      <label class="search-field"><span class="sr-only">搜索应用</span><IconSearch size={20} /><input type="search" bind:value={search} placeholder="搜索名称、描述或标签" /></label>
      <label class="network-field"><span class="sr-only">网络类型</span><select bind:value={network}><option value="all">全部网络</option><option value="internal">内网应用</option><option value="external">外网应用</option></select></label>
      {/if}
    </div>
    {#if selected === 'radar'}
      <div class="section-heading"><h2>一、行业雷达</h2><span class="muted">{issues.length} 期</span></div>
      {#if !issues.length}<div class="empty"><h3>{radarSearch ? '没有匹配的周刊' : '暂无周刊'}</h3><p>{radarSearch ? '试试其他年份或周次。' : '新一期发布后将在这里展示。'}</p>{#if radarSearch}<button onclick={() => radarSearch = ''}>清除搜索</button>{/if}</div>{:else}
        <div class="radar-grid">
          {#each issues as issue (issue.id)}
            <a class="radar-card" href={issue.url} target="_blank" rel="noopener noreferrer" aria-label={`${RADAR_TITLE} · ${issueLabel(issue)}`}>
              <RadarCover year={issue.year} week={issue.week} /><span class="radar-caption">{issueLabel(issue)}</span>
            </a>
          {/each}
        </div>
      {/if}
    {:else}
    <div class="section-heading"><h2>一、{selected === null ? '全部应用' : paths.get(selected)}</h2><span class="muted">{shown.length} 个结果</span></div>
    {#if shown.length === 0}<div class="empty"><IconSearch size={32} /><h3>没有匹配的应用</h3><p>试试其他关键词或分类。</p><button onclick={() => { search = ''; selected = null; network = 'all' }}>重置筛选</button></div>{:else}
      <div class="app-grid">
        {#each shown as app (app.id)}
          <a class="app-card" href={app.url} target="_blank" rel="noopener noreferrer" title={`${app.title} · ${app.network_type === 'internal' ? '内网应用' : '外网应用'}`} aria-label={`${app.title}，${app.network_type === 'internal' ? '内网应用' : '外网应用'}`}>
            <span class="app-icon-wrap"><AppIcon src={app.icon} name={app.title} /><span class="network-badge" class:internal={app.network_type === 'internal'} aria-hidden="true">{app.network_type === 'internal' ? '内' : '外'}</span></span><h3>{app.title}</h3>
          </a>
        {/each}
      </div>
    {/if}
    {/if}
  </div>
</div>
