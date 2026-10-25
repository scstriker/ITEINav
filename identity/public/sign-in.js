const form = document.querySelector('#login')
const status = document.querySelector('#status')
form.addEventListener('submit', async event => {
  event.preventDefault()
  const button = form.querySelector('button')
  button.disabled = true
  status.className = ''
  status.textContent = '正在登录…'
  try {
    const fields = new FormData(form)
    const body = { username: fields.get('username'), password: fields.get('password') }
    if (location.search) body.oauth_query = location.search.slice(1)
    const response = await fetch('/api/auth/sign-in/username', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(response.status === 429 ? '登录尝试过多，请稍后重试。' : '用户名或密码错误，或账号已停用。')
    form.reset()
    if (result.redirect && result.url) location.assign(result.url)
    else {
      const navigation = await (await fetch('/navigation', { cache: 'no-store' })).json()
      if (navigation.login_url && new URL(navigation.login_url).origin === location.origin) location.assign(navigation.login_url)
      else if (result.user?.role === 'admin') location.assign('/admin.html')
      else status.textContent = '已登录，请返回应用继续访问。'
    }
  } catch (error) {
    status.className = 'error'
    status.textContent = '错误：' + (error instanceof Error ? error.message : '登录失败，请重试。')
  } finally { button.disabled = false }
})
