<script lang="ts">
  import { onMount } from 'svelte'
  import IconGripVertical from '@tabler/icons-svelte/icons/grip-vertical'
  import IconPlus from '@tabler/icons-svelte/icons/plus'
  import IconArrowUp from '@tabler/icons-svelte/icons/arrow-up'
  import IconArrowDown from '@tabler/icons-svelte/icons/arrow-down'
  import IconDownload from '@tabler/icons-svelte/icons/download'
  import type { TeamApp, TeamCategory, TeamCatalog, TeamBackup, RadarIssue } from '../../shared/team'
  import { getCategoryPathMap } from '../../shared/categoryHierarchy'
  import { sortableList, type SortTransfer } from '../lib/sortableList'
  import { createOptimisticSortState, runOptimisticSort } from '../lib/appSortQueue'
  import { api, ApiError, errorMessage } from './api'
  import AppIcon from './AppIcon.svelte'
  import RadarCover from './RadarCover.svelte'
  import { issueLabel, newestIssues } from '../../shared/radar'
  let catalog = $state<TeamCatalog>({ version: 0, categories: [], apps: [], radar_issues: [] })
  let members = $state<{ id: string; username: string; active: boolean }[]>([])
  let ready = $state(false), busy = $state(false), conflict = $state(false)
  let message = $state(''), error = $state('')
  let section = $state<'apps' | 'categories' | 'radar' | 'backup'>('apps')
  let appDraft = $state<TeamApp | null>(null), categoryDraft = $state<TeamCategory | null>(null)
  let issueDraft = $state<RadarIssue | null>(null)
  let tags = $state(''), iconURL = $state('')
  let pendingDelete = $state<{ kind: 'apps' | 'categories' | 'radar-issues'; id: number; title: string } | null>(null)
  let importFormat = $state('iteinav'), importFile = $state<File | null>(null)
  let preview = $state<{ document: TeamBackup; warnings: string[] } | null>(null)
  let sortEpoch = $state(0)
  const sortState = createOptimisticSortState()
  const paths = $derived(getCategoryPathMap(catalog.categories))
  const locked = $derived(busy || conflict || !ready)

  async function load() {
    busy = true; error = ''; message = ''
    try {
      const fresh = await api<TeamCatalog>('/api/admin/catalog')
      catalog = fresh; ready = true; conflict = false; appDraft = null; categoryDraft = null; issueDraft = null; preview = null
    } catch (cause) { fail(cause) }
    finally { busy = false }
  }
  function fail(cause: unknown) { error = errorMessage(cause); if (cause instanceof ApiError && cause.status === 409) conflict = true }
  async function mutate(path: string, body: object, method = 'POST', success = '已保存') {
    if (locked) return
    busy = true; error = ''; message = ''
    try {
      const result = await api<{ version: number }>(path, { ...body, expected_version: catalog.version }, method)
      catalog.version = result.version
      // Once a write succeeds, never offer the old version as a second save.
      ready = false
      await load()
      if (ready) message = success
    } catch (cause) { fail(cause) }
    finally { busy = false }
  }
  function editApp(app?: TeamApp) {
    categoryDraft = null; issueDraft = null
    appDraft = app ? structuredClone($state.snapshot(app)) : {
      id: 0, category_id: catalog.categories[0]?.id ?? 0, title: '', url: '', description: '', tags: [], sort: catalog.apps.length,
      network_type: 'external', enabled: true, access: 'all', allowed_user_ids: [], auth_mode: 'separate', source_url: '', deployment_notes: '', icon: '',
    }
    tags = appDraft.tags.join(', '); iconURL = ''; error = ''; message = ''
  }
  function editCategory(category?: TeamCategory) {
    appDraft = null; issueDraft = null
    categoryDraft = category ? { ...category } : { id: 0, title: '', parent_id: null, enabled: true, access: 'all', sort: catalog.categories.length }
    error = ''; message = ''
  }
  async function saveApp(event: SubmitEvent) {
    event.preventDefault(); if (!appDraft) return
    const app = { ...appDraft, tags: tags.split(/[,，]/).map(tag => tag.trim()).filter(Boolean), allowed_user_ids: appDraft.access === 'restricted' ? appDraft.allowed_user_ids : [] }
    await mutate(`/api/admin/apps${app.id ? `/${app.id}` : ''}`, { app }, app.id ? 'PUT' : 'POST')
  }
  async function saveCategory(event: SubmitEvent) {
    event.preventDefault(); if (!categoryDraft) return
    const category = { ...categoryDraft }
    await mutate(`/api/admin/categories${category.id ? `/${category.id}` : ''}`, { category }, category.id ? 'PUT' : 'POST')
  }
  function editIssue(issue?: RadarIssue) {
    appDraft = null; categoryDraft = null
    issueDraft = issue ? { ...issue } : { id: 0, year: new Date().getFullYear(), week: 1, url: '', enabled: true }
    error = ''; message = ''
  }
  async function saveIssue(event: SubmitEvent) {
    event.preventDefault(); if (!issueDraft) return
    const issue = { ...issueDraft }
    await mutate(`/api/admin/radar-issues${issue.id ? `/${issue.id}` : ''}`, { issue }, issue.id ? 'PUT' : 'POST')
  }
  async function reorder(next: TeamCatalog) {
    if (locked) return
    next = { ...next, apps: next.apps.map((row, sort) => ({ ...row, sort })), categories: next.categories.map((row, sort) => ({ ...row, sort })) }
    const previous = $state.snapshot(catalog)
    busy = true; error = ''; message = ''
    await runOptimisticSort(sortState, next.apps.map(row => row.id), {
      applyLocalSort: async () => { catalog = next; sortEpoch++ },
      saveRemoteSort: async () => {
        const result = await api<{ version: number }>('/api/admin/reorder', { expected_version: previous.version,
          apps: next.apps.map(({ id, category_id }) => ({ id, category_id })), categories: next.categories.map(({ id, parent_id }) => ({ id, parent_id })) })
        catalog.version = result.version
      },
      persist: async () => {}, onSuccess: async () => { message = '顺序已保存' },
      restoreOnError: async () => { catalog = previous; sortEpoch++ }, onError: fail,
    })
    busy = false
  }
  function sortApps(categoryId: number, ids: Array<string | number>) {
    const byId = new Map(catalog.apps.map(row => [row.id, row]))
    const ordered = ids.map(id => byId.get(Number(id))!)
    let index = 0
    void reorder({ ...catalog, apps: catalog.apps.map(row => row.category_id === categoryId ? ordered[index++] : row) })
  }
  function transfer(move: SortTransfer) {
    if (!move.toCategoryId) return
    const byId = new Map(catalog.apps.map(row => [row.id, row]))
    const apps = catalog.apps.filter(row => row.category_id !== move.fromCategoryId && row.category_id !== move.toCategoryId)
    apps.push(...move.sourceIds.map(id => byId.get(Number(id))!), ...move.targetIds.map(id => ({ ...byId.get(Number(id))!, category_id: move.toCategoryId! })))
    void reorder({ ...catalog, apps })
  }
  function openDialog(node: HTMLDialogElement) { node.showModal(); return { destroy: () => node.close() } }
  function shift(kind: 'apps' | 'categories', id: number, offset: number) {
    const categoryId = catalog.apps.find(row => row.id === id)?.category_id
    const rows = kind === 'apps' ? catalog.apps.filter(row => row.category_id === categoryId) : [...catalog.categories]
    const index = rows.findIndex(row => row.id === id), target = index + offset
    if (target < 0 || target >= rows.length) return
    ;[rows[index], rows[target]] = [rows[target], rows[index]]
    if (kind === 'apps') sortApps(categoryId!, rows.map(row => row.id))
    else void reorder({ ...catalog, categories: rows as TeamCategory[] })
  }
  async function inspectImport(event: SubmitEvent) {
    event.preventDefault(); if (!importFile || locked) return
    busy = true; error = ''; preview = null
    try {
      if (importFile.size > 2 * 1024 * 1024) throw new Error('文件超过 2 MiB')
      const raw = JSON.parse(await importFile.text())
      const document = importFormat === 'navsphere' ? { format: 'navsphere', schema_version: 1, data: raw } : raw
      preview = await api('/api/admin/import/preview', { document })
    } catch (cause) { fail(cause) }
    finally { busy = false }
  }
  async function exportData() {
    error = ''
    try {
      const data = await api<TeamBackup>('/api/admin/export')
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a'); link.href = url; link.download = `iteinav-v${data.version}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (cause) { fail(cause) }
  }
  async function saveIcon(file?: File) {
    if (!appDraft || locked) return
    busy = true; error = ''
    try {
      const response = file ? await fetch('/api/admin/icons', { method: 'POST', body: file, headers: { 'content-type': file.type } }) : null
      let icon: { url: string }
      if (response) { const body = await response.json() as { msg: string; data: { url: string } }; if (!response.ok) throw new Error(body.msg); icon = body.data }
      else icon = await api('/api/admin/icons/fetch', { url: iconURL })
      appDraft.icon = icon.url; message = '图标已准备好，保存应用后生效'
    } catch (cause) { fail(cause) }
    finally { busy = false }
  }
  onMount(() => { void load(); void api<typeof members>('/api/admin/members').then(value => members = value).catch(fail) })
</script>
<section class="intro"><div><p class="eyebrow">ITEINav / 管理工作台</p><h1>内容管理</h1><p class="muted">维护应用、分类与行业雷达周刊。</p></div><span class="version">数据版本 {catalog.version}</span></section>
<nav class="tabs" aria-label="管理功能">
  <button class:active={section === 'apps'} onclick={() => { section = 'apps'; categoryDraft = null; issueDraft = null }}>应用管理</button>
  <button class:active={section === 'categories'} onclick={() => { section = 'categories'; appDraft = null; issueDraft = null }}>分类管理</button>
  <button class:active={section === 'radar'} onclick={() => { section = 'radar'; appDraft = null; categoryDraft = null }}>行业雷达</button>
  <button class:active={section === 'backup'} onclick={() => { section = 'backup'; appDraft = null; categoryDraft = null; issueDraft = null }}>导入与备份</button>
</nav>
{#if error}<p class="notice error" role="alert">{error}</p>{/if}
{#if message}<p class="notice" role="status">{message}</p>{/if}
{#if conflict || !ready}<div class="notice"><p>{conflict ? '本地修改尚未保存。重新载入会放弃当前草稿，请先复制需要保留的内容。' : '正在准备数据；加载失败时可重试。'}</p><button disabled={busy} onclick={load}>重新载入数据</button></div>{/if}
{#if ready}
  {#if appDraft}
    <form class="editor" onsubmit={saveApp}>
      <div class="section-heading"><h2>一、{appDraft.id ? '编辑应用' : '新建应用'}</h2><button type="button" disabled={busy} onclick={() => appDraft = null}>取消编辑</button></div>
      <fieldset disabled={locked} class="form-grid">
        <label>应用名称<input bind:value={appDraft.title} required maxlength="120" /></label>
        <label>访问地址<input type="url" bind:value={appDraft.url} required maxlength="2048" placeholder="https://app.example.com" /></label>
        <label>所属分类<select bind:value={appDraft.category_id} required>{#each catalog.categories as category}<option value={category.id}>{paths.get(category.id)}</option>{/each}</select></label>
        <label>网络类型<select bind:value={appDraft.network_type}><option value="internal">内网应用</option><option value="external">外网应用</option></select></label>
        <label>身份接入<select bind:value={appDraft.auth_mode}><option value="separate">需独立登录</option><option value="oidc">统一登录（OIDC）</option><option value="proxy">可信代理登录</option></select></label>
        <label>访问范围<select bind:value={appDraft.access}><option value="all">全部成员</option><option value="admin">仅管理员</option><option value="restricted">指定成员及管理员</option></select></label>
        {#if appDraft.access === 'restricted'}<fieldset class="wide member-picker"><legend>指定成员</legend>{#each members as member}<label class="check"><input type="checkbox" value={member.id} bind:group={appDraft.allowed_user_ids} />{member.username}{member.active ? '' : '（停用）'}</label>{/each}{#if !members.length}<p>暂无成员，请先在成员管理中创建。</p>{/if}</fieldset>{/if}
        <label class="wide">应用说明<textarea bind:value={appDraft.description} maxlength="2000" rows="3"></textarea></label>
        <label class="wide">标签<input bind:value={tags} placeholder="用逗号分隔，如：科研, 协作" /></label>
        <label>源站地址（仅管理员可见）<input type="url" bind:value={appDraft.source_url} maxlength="2048" /></label>
        <label>部署备注（仅管理员可见）<input bind:value={appDraft.deployment_notes} maxlength="4000" /></label>
        <div class="wide icon-editor"><AppIcon src={appDraft.icon} name={appDraft.title} /><label>上传图标<input type="file" accept="image/png,image/jpeg,image/webp,image/x-icon" onchange={event => { const file = event.currentTarget.files?.[0]; if (file) void saveIcon(file) }} /></label><button type="button" onclick={() => { if (appDraft) appDraft.icon = '' }}>使用名称首字</button></div>
        <p class="wide muted">新建应用未指定图标时，将尝试获取网站 favicon；获取失败时使用名称首字。</p>
        <div class="wide inline-form"><label>抓取 HTTPS 图标<input type="url" bind:value={iconURL} placeholder="https://public.example.com/icon.png" /></label><button type="button" disabled={!iconURL} onclick={() => saveIcon()}>抓取图标</button></div>
        <label class="check wide"><input type="checkbox" bind:checked={appDraft.enabled} />启用应用</label>
      </fieldset>
      <div class="form-actions"><button class="primary" disabled={locked} type="submit">保存应用</button></div>
    </form>
  {:else if categoryDraft}
    <form class="editor" onsubmit={saveCategory}>
      <div class="section-heading"><h2>一、{categoryDraft.id ? '编辑分类' : '新建分类'}</h2><button type="button" disabled={busy} onclick={() => categoryDraft = null}>取消编辑</button></div>
      <fieldset disabled={locked} class="form-grid">
        <label>分类名称<input bind:value={categoryDraft.title} required maxlength="80" /></label>
        <label>上级分类<select bind:value={categoryDraft.parent_id}><option value={null}>主分类</option>{#each catalog.categories.filter(row => row.parent_id === null && row.id !== categoryDraft?.id) as category}<option value={category.id}>{category.title}</option>{/each}</select></label>
        <label>分类可见范围<select bind:value={categoryDraft.access}><option value="all">全部成员</option><option value="admin">仅管理员</option></select></label>
        <label class="check"><input type="checkbox" bind:checked={categoryDraft.enabled} />启用分类</label>
      </fieldset><div class="form-actions"><button class="primary" disabled={locked}>保存分类</button></div>
    </form>
  {:else if issueDraft}
    <form class="editor" onsubmit={saveIssue}>
      <div class="section-heading"><h2>一、{issueDraft.id ? '编辑周刊' : '新建周刊'}</h2><button type="button" disabled={busy} onclick={() => issueDraft = null}>取消编辑</button></div>
      <div class="radar-editor">
        <fieldset disabled={locked} class="form-grid">
          <label>年份<input type="number" bind:value={issueDraft.year} required min="1000" max="9999" step="1" /></label>
          <label>周次<input type="number" bind:value={issueDraft.week} required min="1" max="53" step="1" /></label>
          <label class="wide">周刊网页地址<input type="url" bind:value={issueDraft.url} required maxlength="2048" placeholder="https://news.example.com/weekly/45" /></label>
          <p class="wide muted">填写刊物标注的年份和周次；读者点击封面后直接打开网页。</p>
          <label class="check wide"><input type="checkbox" bind:checked={issueDraft.enabled} />启用周刊</label>
        </fieldset>
        <div class="radar-preview"><p class="muted">封面预览</p><RadarCover year={issueDraft.year} week={issueDraft.week} /></div>
      </div>
      <div class="form-actions"><button class="primary" disabled={locked} type="submit">保存周刊</button></div>
    </form>
  {:else if section === 'radar'}
    <div class="section-heading"><h2>一、行业雷达周刊</h2><button class="primary" disabled={locked} onclick={() => editIssue()}><IconPlus size={18} />新建周刊</button></div>
    {#if !catalog.radar_issues.length}<div class="empty"><h3>暂无周刊</h3><p>填写年份、周次和网页地址，即可发布。</p></div>{/if}
    {#each newestIssues(catalog.radar_issues) as issue (issue.id)}
      <div class="radar-admin-row">
        <RadarCover year={issue.year} week={issue.week} />
        <div class="row-title"><strong>{issueLabel(issue)}</strong><span class="muted">{issue.enabled ? '已启用' : '已停用'}</span><a href={issue.url} target="_blank" rel="noopener noreferrer">打开网页</a></div>
        <div class="row-actions">
          <button disabled={locked} aria-label={'编辑' + issueLabel(issue)} onclick={() => editIssue(issue)}>编辑</button>
          <button disabled={locked} aria-label={(issue.enabled ? '停用' : '启用') + issueLabel(issue)} onclick={() => mutate(`/api/admin/radar-issues/${issue.id}`, { issue: { ...issue, enabled: !issue.enabled } }, 'PUT', issue.enabled ? '已停用' : '已启用')}>{issue.enabled ? '停用' : '启用'}</button>
          <button disabled={locked} aria-label={'删除' + issueLabel(issue)} onclick={() => pendingDelete = { kind: 'radar-issues', id: issue.id, title: issueLabel(issue) }}>删除</button>
        </div>
      </div>
    {/each}
  {:else if section === 'apps'}
    <div class="section-heading"><div><h2>一、应用列表</h2><p class="muted">拖动手柄调整顺序或移入其他分类，也可编辑所属分类。</p></div><button class="primary" disabled={locked || !catalog.categories.length} onclick={() => editApp()}><IconPlus size={18} />新建应用</button></div>
    {#if !catalog.categories.length}<div class="empty"><h3>先创建一个分类</h3><p>分类用于组织应用，也能统一限制可见范围。</p><button onclick={() => { section = 'categories'; editCategory() }}>新建分类</button></div>{/if}
    {#key sortEpoch}{#each catalog.categories as category (category.id)}
      <section class="admin-group"><h3>{paths.get(category.id)}{!category.enabled ? ' · 已停用' : ''}</h3>
        <div class="app-rows" data-sort-category-id={category.id} use:sortableList={{ enabled: !locked, onSort: ids => sortApps(category.id, ids), group: 'team-apps', handle: '[data-drag-handle]', onTransfer: transfer }}>
          {#each catalog.apps.filter(row => row.category_id === category.id) as app (app.id)}
            <div class="admin-row" data-sortable-item data-sort-id={app.id}>
              <button class="icon-button" disabled={locked} data-drag-handle aria-label={'拖动' + app.title}><IconGripVertical size={20} /></button><AppIcon src={app.icon} name={app.title} />
              <div class="row-title"><strong>{app.title}</strong><span class="muted">{app.enabled ? '已启用' : '已停用'} · {app.access === 'all' ? '全部成员' : app.access === 'admin' ? '仅管理员' : '指定成员'}</span></div>
              <div class="row-actions"><button class="icon-button" disabled={locked} aria-label={'上移' + app.title} onclick={() => shift('apps', app.id, -1)}><IconArrowUp size={18} /></button><button class="icon-button" disabled={locked} aria-label={'下移' + app.title} onclick={() => shift('apps', app.id, 1)}><IconArrowDown size={18} /></button><button disabled={locked} aria-label={'编辑' + app.title} onclick={() => editApp(app)}>编辑</button><button disabled={locked} aria-label={'删除' + app.title} onclick={() => pendingDelete = { kind: 'apps', id: app.id, title: app.title }}>删除</button></div>
            </div>
          {/each}
        </div>
      </section>
    {/each}{/key}
  {:else if section === 'categories'}
    <div class="section-heading"><h2>一、分类列表</h2><button class="primary" disabled={locked} onclick={() => editCategory()}><IconPlus size={18} />新建分类</button></div>
    {#key sortEpoch}<div class="category-rows" use:sortableList={{ enabled: !locked, handle: '[data-drag-handle]', onSort: ids => reorder({ ...catalog, categories: ids.map(id => catalog.categories.find(row => row.id === Number(id))!) }) }}>
      {#each catalog.categories as category (category.id)}<div class="admin-row" data-sortable-item data-sort-id={category.id}>
        <button class="icon-button" disabled={locked} data-drag-handle aria-label={'拖动' + category.title}><IconGripVertical size={20} /></button><div class="row-title"><strong>{paths.get(category.id)}</strong><span class="muted">{category.enabled ? '已启用' : '已停用'} · {category.access === 'all' ? '全部成员' : '仅管理员'}</span></div>
        <div class="row-actions"><button disabled={locked} aria-label={'上移' + category.title} onclick={() => shift('categories', category.id, -1)}><IconArrowUp size={18} /></button><button disabled={locked} aria-label={'下移' + category.title} onclick={() => shift('categories', category.id, 1)}><IconArrowDown size={18} /></button><button disabled={locked} aria-label={'编辑' + category.title} onclick={() => editCategory(category)}>编辑</button><button disabled={locked} aria-label={'删除' + category.title} onclick={() => pendingDelete = { kind: 'categories', id: category.id, title: category.title }}>删除</button></div>
      </div>{/each}
    </div>{/key}
  {:else}
    <div class="backup-grid"><section class="editor"><h2>一、导出备份</h2><p>保存分类、应用、访问范围和行业雷达周刊。图标随导航数据库（D1）备份；使用 R2 的部署需另存图标文件。</p><button onclick={exportData}><IconDownload size={18} />导出 JSON</button></section>
      <form class="editor" onsubmit={inspectImport}><h2>二、导入数据</h2><p>版本 2 备份还会替换行业雷达周刊；旧格式保留现有周刊。请先导出备份。</p><label>文件格式<select bind:value={importFormat} onchange={() => preview = null}><option value="iteinav">ITEINav 备份</option><option value="navsphere">NavSphere JSON</option></select></label><label>选择 JSON 文件<input type="file" accept="application/json,.json" onchange={event => { importFile = event.currentTarget.files?.[0] ?? null; preview = null }} /></label><button disabled={locked || !importFile}>校验并预览</button></form></div>
    {#if preview}<section class="editor"><h2>三、导入预览</h2><p>{preview.document.categories.length} 个分类，{preview.document.apps.length} 个应用，{preview.document.schema_version === 2 ? preview.document.radar_issues.length + ' 期周刊' : '现有周刊保留'}；当前版本 {catalog.version}。</p>{#each preview.warnings as warning}<p class="notice">{warning}</p>{/each}<ul>{#each preview.document.categories as category}<li>{category.title}</li>{/each}</ul><p>确认后将整体替换当前目录。</p><button class="danger" disabled={locked} onclick={() => mutate('/api/admin/import', { document: preview!.document }, 'POST', '导入完成')}>确认替换目录</button></section>{/if}
  {/if}
{/if}
{#if pendingDelete}<dialog class="confirm-panel" aria-labelledby="delete-title" use:openDialog oncancel={() => pendingDelete = null}><h2 id="delete-title">删除“{pendingDelete.title}”？</h2><p>删除后可通过之前的备份恢复。</p><div class="form-actions"><button disabled={busy} onclick={() => pendingDelete = null}>取消</button><button class="danger" disabled={locked} onclick={async () => { const item = pendingDelete!; pendingDelete = null; await mutate(`/api/admin/${item.kind}/${item.id}`, {}, 'DELETE', '已删除') }}>确认删除</button></div></dialog>{/if}
