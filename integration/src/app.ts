import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import { eventStream, webSocket } from './streams'

export interface AccountState {
  id: string
  username: string
  email: string
  role: string
  active: boolean
}
export interface DemoEnv {
  APP_KIND: 'web' | 'agent'
  PUBLIC_ORIGIN: string
  ACCESS_TEAM_DOMAIN: string
  ACCESS_AUD: string
  IDENTITY: { getAccountByEmail(email: string): Promise<AccountState | null> }
  ASSETS?: { fetch(request: Request): Promise<Response> }
}

const jwks = new Map<string, JWTVerifyGetKey>()
function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
}

export async function handleDemo(request: Request, env: DemoEnv, keys?: JWTVerifyGetKey): Promise<Response> {
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(env.ACCESS_TEAM_DOMAIN) || !env.ACCESS_AUD) {
    return reply({ error: 'not_configured' }, 503)
  }
  if (new URL(request.url).origin !== env.PUBLIC_ORIGIN) return reply({ error: 'wrong_origin' }, 421)
  let email: string
  let expires: number
  try {
    const issuer = `https://${env.ACCESS_TEAM_DOMAIN}`
    if (!keys) {
      if (!jwks.has(issuer)) jwks.set(issuer, createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`)))
      keys = jwks.get(issuer)!
    }
    const { payload } = await jwtVerify(request.headers.get('cf-access-jwt-assertion') ?? '', keys, {
      issuer, audience: env.ACCESS_AUD, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'sub', 'email'],
    })
    if (payload.type !== 'app' || typeof payload.email !== 'string' || !payload.sub) throw new Error('invalid identity')
    email = payload.email
    expires = payload.exp!
  } catch {
    return reply({ error: 'unauthorized' }, 401)
  }
  let account: AccountState | null
  try {
    account = await env.IDENTITY.getAccountByEmail(email)
  } catch {
    return reply({ error: 'identity_unavailable' }, 503)
  }
  if (!account?.active || !['admin', 'user'].includes(account.role)) return reply({ error: 'forbidden' }, 403)
  const path = new URL(request.url).pathname
  if (request.method !== 'GET') return reply({ error: 'method_not_allowed' }, 405)
  if (path === '/api/me') return reply({ id: account.id, username: account.username, role: account.role, app: env.APP_KIND })
  if (path === '/api/admin') return account.role === 'admin' ? reply({ ok: true }) : reply({ error: 'forbidden' }, 403)
  const stillAllowed = async () => {
    if (Date.now() >= expires * 1000) return false
    try {
      const current = await env.IDENTITY.getAccountByEmail(email)
      return !!current?.active && current.id === account.id && ['admin', 'user'].includes(current.role)
    } catch { return false }
  }
  if (env.APP_KIND === 'agent' && path === '/events') return eventStream(request, stillAllowed)
  if (env.APP_KIND === 'agent' && path === '/socket') {
    if (request.headers.get('origin') !== env.PUBLIC_ORIGIN) return reply({ error: 'forbidden_origin' }, 403)
    return webSocket(request, stillAllowed)
  }
  if (env.ASSETS && ['/', '/demo.js', '/demo.css', '/tokens.css'].includes(path)) {
    const asset = await env.ASSETS.fetch(request)
    const response = new Response(asset.body, asset)
    response.headers.set('cache-control', 'no-store')
    response.headers.set('x-content-type-options', 'nosniff')
    response.headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
    return response
  }
  return reply({ error: 'not_found' }, 404)
}
