import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'

const filename = process.argv[2]
if (!filename?.endsWith('.local.json')) throw new Error('Provide an ignored cloudflare.local.json file')
const target = JSON.parse(readFileSync(filename, 'utf8'))
if (!/^[a-f0-9]{32}$/.test(target.accountId) || !/^[a-f0-9]{32}$/.test(target.zoneId)) throw new Error('Account and zone IDs are required')
// A scoped API token may be supplied through the environment or this local file.
// Otherwise reuse Wrangler OAuth without printing it or modifying its configuration.
let token = process.env.CLOUDFLARE_API_TOKEN
if (!token) {
  const candidates = [
    ...(process.env.APPDATA ? [join(process.env.APPDATA, 'xdg.config', '.wrangler', 'config', 'default.toml')] : []),
    join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), '.wrangler', 'config', 'default.toml'),
    join(homedir(), '.wrangler', 'config', 'default.toml'),
  ]
  const config = candidates.find(existsSync)
  if (config) token = /oauth_token\s*=\s*"([^"]+)"/.exec(readFileSync(config, 'utf8'))?.[1]
}
const accessToken = target.apiToken || token
if (!token && !accessToken) throw new Error('Cloudflare credentials unavailable; run Wrangler login or provide a scoped local API token')
const endpoints = {
  zone: `/zones/${target.zoneId}`,
  organization: `/accounts/${target.accountId}/access/organizations`,
  identityProviders: `/accounts/${target.accountId}/access/identity_providers`,
  applications: `/accounts/${target.accountId}/access/apps`,
  tunnels: `/accounts/${target.accountId}/cfd_tunnel?is_deleted=false`,
}
const checks = await Promise.all(Object.entries(endpoints).map(async ([name, endpoint]) => {
  try {
    const response = await fetch('https://api.cloudflare.com/client/v4' + endpoint, {
      headers: { authorization: 'Bearer ' + (endpoint.includes('/access/') ? accessToken : token || accessToken) }, signal: AbortSignal.timeout(25000),
    })
    const body = await response.json()
    const result = { name, status: response.status, success: response.ok && body.success === true }
    if (!result.success && body.errors?.some(error => String(error.message).includes('access.api.error.not_enabled'))) {
      result.reason = 'access_not_enabled'
    }
    if (result.success && name === 'zone') result.value = { name: body.result.name, status: body.result.status }
    if (result.success && name === 'organization') result.value = { name: body.result.name, authDomain: body.result.auth_domain }
    if (result.success && Array.isArray(body.result)) result.count = body.result.length
    return result
  } catch { return { name, status: 'network_error', success: false } }
}))
writeFileSync(join(dirname(filename), 'preflight.local.json'), JSON.stringify({ checkedAt: new Date().toISOString(), checks }, null, 2) + '\n')
for (const check of checks) console.log(`${check.name}: ${check.success ? 'PASS' : 'BLOCKED'} (${check.status})${check.reason ? ' ' + check.reason : ''}`)
console.log('Read-only check. No cloud resources were created or changed.')
if (checks.some(check => !check.success)) process.exitCode = 2
