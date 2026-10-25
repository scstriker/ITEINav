import { existsSync, readFileSync } from 'node:fs'
import { resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const identity = args.includes('--identity')
const target = identity ? 'identity' : 'navigation'
const config = resolve(root, identity ? 'identity/wrangler.local.jsonc' : 'wrangler.team.local.jsonc')
function requireCondition(condition, message) { if (!condition) throw new Error(message) }
function origin(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value && !url.port && !url.username && !url.password
      && /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname)
      && !/(^|\.)(example\.(com|net|org)|localhost|local|internal|invalid|test)$/.test(url.hostname)
  } catch { return false }
}
try {
  requireCondition(args.every(arg => ['--identity', '--check', '--dry-run', '--deploy'].includes(arg)), 'Unknown argument')
  requireCondition(args.filter(arg => ['--check', '--dry-run', '--deploy'].includes(arg)).length <= 1, 'Select one action')
  requireCondition(existsSync(config), `Create ${relative(root, config)} from its public template; see docs/guides/OPERATIONS.md`)
  requireCondition(spawnSync('git', ['ls-files', '--error-unmatch', '--', config], { cwd: root, stdio: 'ignore' }).status !== 0, 'Private deployment configuration must not be tracked by Git')
  requireCondition(spawnSync('git', ['check-ignore', '-q', '--', config], { cwd: root, stdio: 'ignore' }).status === 0, 'Private deployment configuration must be ignored by Git')
  // Templates intentionally use plain JSON, a subset of JSONC. Do not print config or parse errors.
  let value
  try { value = JSON.parse(readFileSync(config, 'utf8')) } catch { throw new Error('Deployment configuration must contain valid JSON') }
  requireCondition(!value.env, 'Use the dedicated configuration without environment overrides')
  const session = value.vars?.AUTH_MODE === 'session'
  requireCondition(!value.vars?.AUTH_MODE || ['access', 'session'].includes(value.vars.AUTH_MODE), 'Unknown authentication mode')
  requireCondition(/^[a-f0-9]{32}$/.test(value.account_id ?? ''), 'A Cloudflare account_id is required')
  requireCondition(value.workers_dev === false && value.preview_urls === false, 'Default and preview domains must be disabled')
  requireCondition(resolve(dirname(config), value.main ?? '') === resolve(root, identity ? 'identity/src/index.ts' : 'worker/team/index.ts'), 'Wrong Worker entry point')
  requireCondition(value.assets?.run_worker_first === true && value.assets.binding === 'ASSETS', 'Static assets must run through authentication')
  requireCondition(resolve(dirname(config), value.assets.directory ?? '') === resolve(root, identity ? 'identity/public' : 'dist-team'), 'Wrong static asset directory')
  requireCondition(origin(value.vars?.AUTH_URL) && origin(identity ? value.vars?.NAV_URL : value.vars?.PUBLIC_ORIGIN), 'Configure production HTTPS origins without trailing paths')
  const publicOrigin = identity ? value.vars.AUTH_URL : value.vars.PUBLIC_ORIGIN
  requireCondition(session ? value.vars.AUTH_URL === (identity ? value.vars.NAV_URL : value.vars.PUBLIC_ORIGIN) : value.vars.AUTH_URL !== (identity ? value.vars.NAV_URL : value.vars.PUBLIC_ORIGIN), session ? 'Session mode requires the same public origin' : 'Identity and navigation need separate origins')
  if (session && identity) requireCondition(!value.routes?.length, 'Session identity Worker must only be reachable through service bindings')
  else requireCondition(value.routes?.length === 1 && value.routes[0].custom_domain === true && value.routes[0].pattern === new URL(publicOrigin).hostname, 'Use one exact custom domain matching the public origin')
  const binding = value.d1_databases?.find(db => db.binding === (identity ? 'AUTH_DB' : 'DB'))
  requireCondition(/^[a-f0-9-]{36}$/.test(binding?.database_id ?? '') && !binding.database_id.startsWith('00000000-'), 'Replace the placeholder D1 ID')
  requireCondition(value.observability?.logs?.enabled === true && value.observability.logs.invocation_logs === false, 'Enable structured logs and disable raw invocation URL logs')
  requireCondition(!Object.keys(value.vars ?? {}).some(key => /SECRET|TOKEN|PASSWORD/.test(key)), 'Use Wrangler secrets for credentials')
  if (!identity) {
    if (!session) requireCondition(/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(value.vars.ACCESS_TEAM_DOMAIN ?? '') && /^[a-f0-9]{64}$/.test(value.vars.ACCESS_AUD ?? ''), 'Configure the real Access team domain and application AUD')
    requireCondition(value.services?.some(service => service.binding === 'IDENTITY' && service.entrypoint === 'IdentityDirectory'), 'IdentityDirectory service binding is required')
    if (session) requireCondition(value.services?.some(service => service.binding === 'AUTH_SERVICE' && !service.entrypoint && service.service === value.services.find(item => item.binding === 'IDENTITY')?.service), 'Session authentication needs the matching private identity HTTP service')
    requireCondition(!value.vars.ICON_STORAGE || ['r2', 'd1'].includes(value.vars.ICON_STORAGE), 'Unknown icon storage')
    if (value.vars.ICON_STORAGE !== 'd1') requireCondition(value.r2_buckets?.some(bucket => bucket.binding === 'ICONS' && bucket.bucket_name), 'ICONS R2 binding is required')
  }
  console.log(`PASS: ${target} deployment configuration (${session ? 'session' : 'access'}). Live authentication still requires verification.`)
  if (!args.includes('--check')) {
    const build = spawnSync(process.execPath, identity ? ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--dry-run', '--config', config, '--outdir', 'identity/dist'] : ['node_modules/vite/bin/vite.js', 'build', '--config', 'vite.team.config.ts'], { cwd: root, stdio: 'inherit' })
    requireCondition(build.status === 0, 'Build failed')
    if (!identity || args.includes('--deploy')) {
      const run = spawnSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'deploy', '--config', config, ...(args.includes('--deploy') ? [] : ['--dry-run'])], { cwd: root, stdio: 'inherit' })
      requireCondition(run.status === 0, 'Wrangler command failed')
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Deployment preparation failed')
  process.exitCode = 1
}
