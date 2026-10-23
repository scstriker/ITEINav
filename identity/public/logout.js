async function logout() {
  const status = document.querySelector('#status')
  try {
    const response = await fetch('/api/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    if (!response.ok) throw new Error('身份会话退出失败，请刷新重试。')
    const navigation = await (await fetch('/navigation', { cache: 'no-store' })).json()
    if (navigation.url) location.replace(navigation.url)
    else status.textContent = '身份会话已退出。导航地址尚未配置。'
  } catch (error) { status.className = 'error'; status.textContent = '错误：' + (error instanceof Error ? error.message : '退出失败') }
}
void logout()
