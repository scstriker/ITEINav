const $ = selector => document.querySelector(selector)
const status = $('#status')
let selected = null, offset = 0, total = 0, busy = false
async function request(path, body) {
  const response = await fetch('/api/auth' + path, { cache: 'no-store', ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const value = await response.json()
  if (!response.ok) throw new Error(response.status === 429 ? '操作过于频繁，请稍后重试。' : value.message || '操作失败，请确认账号权限。')
  return value
}
function closeEditor() { $('#create').hidden = true; $('#edit').hidden = true; $('#create').reset(); $('#password-form').reset(); selected = null }
function edit(user) {
  closeEditor(); selected = user; $('#edit').hidden = false
  $('#edit-title').textContent = '二、管理成员 · ' + (user.username || user.name)
  $('#member-id').textContent = '成员 ID：' + user.id
  $('#role').value = user.role; $('#toggle-active').textContent = user.banned ? '重新启用账号' : '停用账号并撤销身份会话'
  $('#edit').scrollIntoView({ behavior: 'smooth', block: 'start' })
}
async function load() {
  const result = await request('/admin/list-users?limit=50&offset=' + offset + '&sortBy=createdAt&sortDirection=desc')
  total = result.total; $('#members').replaceChildren()
  for (const user of result.users) {
    const row = document.createElement('tr')
    for (const value of [user.username || user.name, user.role === 'admin' ? '管理员' : '成员', user.banned ? '已停用' : '已启用']) { const cell = document.createElement('td'); cell.textContent = value; row.append(cell) }
    const cell = document.createElement('td'), button = document.createElement('button')
    button.textContent = '管理'; button.setAttribute('aria-label', '管理' + (user.username || user.name)); button.onclick = () => edit(user); cell.append(button); row.append(cell); $('#members').append(row)
  }
  $('#page').textContent = '第 ' + (offset / 50 + 1) + ' 页，共 ' + total + ' 人'
  $('#previous').disabled = offset === 0; $('#next').disabled = offset + 50 >= total
}
async function action(run, success) {
  if (busy) return; busy = true
  $('#workspace').querySelectorAll('button').forEach(button => button.disabled = true)
  status.className = ''; status.textContent = '正在处理…'
  try { await run(); closeEditor(); await load(); status.textContent = success }
  catch (error) { status.className = 'error'; status.textContent = '错误：' + (error instanceof Error ? error.message : '请求失败') }
  finally { busy = false; $('#workspace').querySelectorAll('button').forEach(button => button.disabled = false); $('#previous').disabled = offset === 0; $('#next').disabled = offset + 50 >= total }
}
$('#new-member').onclick = () => { closeEditor(); $('#create').hidden = false; $('#create input').focus() }
document.querySelectorAll('.cancel').forEach(button => button.onclick = closeEditor)
$('#previous').onclick = () => { offset = Math.max(0, offset - 50); void action(async () => {}, '') }
$('#next').onclick = () => { offset += 50; void action(async () => {}, '') }
$('#create').onsubmit = event => {
  event.preventDefault(); const fields = new FormData(event.currentTarget)
  void action(() => request('/admin/create-user', { name: fields.get('name'), email: fields.get('email'), password: fields.get('password'), role: fields.get('role'), data: { username: fields.get('username') } }), '成员已创建。')
}
$('#role-form').onsubmit = event => { event.preventDefault(); if (selected) void action(() => request('/admin/set-role', { userId: selected.id, role: $('#role').value }), '角色已更新。') }
$('#password-form').onsubmit = event => {
  event.preventDefault(); if (!selected) return
  const id = selected.id, password = $('#new-password').value
  void action(async () => {
    await request('/admin/set-user-password', { userId: id, newPassword: password })
    $('#new-password').value = ''
    try { await request('/admin/revoke-user-sessions', { userId: id }) }
    catch { throw new Error('密码已更新，但会话撤销失败。请点击“撤销身份会话”重试。') }
  }, '密码已重置，身份会话已撤销。')
}
$('#toggle-active').onclick = () => { if (selected) void action(() => request(selected.banned ? '/admin/unban-user' : '/admin/ban-user', { userId: selected.id }), '账号状态已更新。') }
$('#revoke').onclick = () => { if (selected) void action(() => request('/admin/revoke-user-sessions', { userId: selected.id }), '身份会话已撤销。') }
async function start() {
  try {
    const session = await request('/get-session')
    if (session?.user?.role !== 'admin') throw new Error('请先使用管理员账号登录。')
    $('#workspace').hidden = false; await load(); status.textContent = '当前管理员：' + (session.user.username || session.user.name)
  } catch (error) { status.className = 'error'; status.textContent = '错误：' + (error instanceof Error ? error.message : '加载失败') }
}
void start()
