const form = document.querySelector('#login')
const recovery = document.querySelector('#recovery')
const complete = document.querySelector('#complete')
const status = document.querySelector('#status')
const showRecovery = document.querySelector('#show-recovery')
const showLogin = document.querySelector('#show-login')
let challenge = null

function setStatus(text, error = false) {
  status.className = error ? 'error' : ''
  status.textContent = text
}

function show(target, message = '') {
  for (const panel of [form, recovery, complete]) panel.hidden = panel !== target
  showRecovery.hidden = target !== form
  showLogin.hidden = target === form
  document.querySelector('#login-note').hidden = target !== form
  setStatus(message)
  target.querySelector('input').focus()
}

function send(path, body) {
  return fetch('/api/auth' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
}

async function submit(event, message, action) {
  event.preventDefault()
  const target = event.currentTarget
  const button = target.querySelector('button')
  const fields = Object.fromEntries(new FormData(target))
  button.disabled = true
  showLogin.disabled = true
  showRecovery.disabled = true
  setStatus(message)
  try {
    await action(fields)
  } catch (error) {
    setStatus(error instanceof Error ? error.message : '操作失败，请重试。', true)
  } finally {
    button.disabled = false
    showLogin.disabled = false
    showRecovery.disabled = false
  }
}

function begin(purpose, id, message) {
  challenge = { purpose, challenge: id }
  complete.reset()
  show(complete, message)
}

showRecovery.onclick = () => show(recovery)
showLogin.onclick = () => {
  challenge = null
  complete.reset()
  show(form)
}

form.addEventListener('submit', event => void submit(event, '正在登录…', async fields => {
    if (location.search) fields.oauth_query = location.search.slice(1)
    const response = await send('/sign-in/username', fields)
    const result = await response.json()
    if (!response.ok) throw new Error(response.status === 429 ? '请求过多，请稍后重试。' : '用户名或密码错误，或账号已停用。')
    if (result.activation) {
      form.elements.password.value = ''
      begin('activation', result.challenge, '请检查预先登记的邮箱。输入验证码并设置个人密码后，即可登录。')
      return
    }
    form.reset()
    if (result.redirect && result.url) location.assign(result.url)
    else {
      const navigation = await (await fetch('/navigation', { cache: 'no-store' })).json()
      if (navigation.login_url && new URL(navigation.login_url).origin === location.origin) location.assign(navigation.login_url)
      else if (result.user?.role === 'admin') location.assign('/admin.html')
      else status.textContent = '已登录，请返回应用继续访问。'
    }
}))

recovery.addEventListener('submit', event => void submit(event, '正在申请验证码…', async ({ email }) => {
  const response = await send('/iteinav/recovery', { email })
  if (!response.ok) throw new Error(response.status === 429 ? '请求过多，请一分钟后重试。' : '暂时无法发送，请重试或联系管理员。')
  const result = await response.json()
  begin('recovery', result.challenge, '如果该邮箱可用于找回密码，请查收验证码。验证码有效期为 10 分钟。')
}))

complete.addEventListener('submit', event => void submit(event, '正在保存…', async ({ code, newPassword, confirmPassword }) => {
  if (!challenge) throw new Error('请重新申请邮件验证码。')
  if (newPassword !== confirmPassword) throw new Error('两次输入的密码不一致。')
  const response = await send('/iteinav/complete', { ...challenge, code, newPassword })
  if (!response.ok) {
    const result = await response.json()
    const messages = {
      INVALID_CODE: '验证码有误、已用过或已过期。请确认输入，或返回后重新申请。',
      INVALID_PASSWORD: '请确认新密码符合页面要求，并使用与初始口令不同的密码。',
      TRY_LATER: '请求过多，请稍后重试。',
    }
    throw new Error(messages[result.code] || '暂时无法保存，请重试或联系管理员。')
  }
  challenge = null
  complete.reset()
  recovery.reset()
  show(form, '新密码已保存，请用新密码登录。')
}))
