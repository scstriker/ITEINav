import { readFile } from 'node:fs/promises'
import { memberRoster } from '../src/memberProvision.ts'

const [filename, target, mode] = process.argv.slice(2)
if (!filename || (mode && mode !== '--apply')) {
  throw new Error('Usage: npm run provision:members -- <roster.json> [<origin>] [--apply]')
}
const members = memberRoster(JSON.parse(await readFile(filename, 'utf8')))
if (!members) throw new Error('Invalid roster: check name, username, email and duplicates (maximum 50).')
if (!target) {
  console.log(`${members.length} roster entries passed validation.`)
} else {
  const origin = new URL(target)
  const isLocal = ['localhost', '127.0.0.1'].includes(origin.hostname) && origin.protocol === 'http:'
  if ((!isLocal && origin.protocol !== 'https:') || origin.origin !== target) throw new Error('Use the exact HTTPS navigation origin, with no path or trailing slash.')
  const { ITEINAV_ADMIN_USERNAME: username, ITEINAV_ADMIN_PASSWORD: password } = process.env
  if (!username || !password) throw new Error('Load administrator credentials in ITEINAV_ADMIN_USERNAME and ITEINAV_ADMIN_PASSWORD.')
  const post = (path, body, cookie = '') => fetch(origin.origin + '/api/auth' + path, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json', origin: origin.origin, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body),
  })
  const login = await post('/sign-in/username', { username, password })
  const cookie = login.headers.getSetCookie().map(header => header.split(';', 1)[0]).join('; ')
  if (!login.ok || !cookie || (await login.json()).user?.role !== 'admin') throw new Error(`Administrator login failed (${login.status}).`)
  try {
    const invoke = async preview => {
      const response = await post('/iteinav/provision-members', { members, preview }, cookie)
      if (!response.ok) throw new Error(`Provisioning request failed (${response.status}).`)
      return (await response.json()).members
    }
    const preview = await invoke(true)
    if (mode && preview.some(row => row.status === 'conflict')) {
      console.table(preview)
      throw new Error('Resolve roster conflicts before creating accounts.')
    }
    const result = mode ? await invoke(false) : preview
    console.table(result)
    if (result.some(row => row.status === 'conflict')) process.exitCode = 1
  } finally {
    await post('/sign-out', {}, cookie).catch(() => {})
  }
}
