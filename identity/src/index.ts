import { WorkerEntrypoint } from 'cloudflare:workers'
import { createIdentity, normalizeCookieDomain } from './auth'
import tokens from '../../itei-design-system/tokens.css'
import { loggedRequest } from '../../shared/requestLog'
import { activationConfigured, finishMemberMail, isMemberJson, mailError, memberBody, pendingLogin, startRecovery } from './memberMail'
import { memberRoster, provisionMembers } from './memberProvision'

export interface IdentityEnv {
  AUTH_DB: D1Database
  ASSETS: Fetcher
  AUTH_URL: string
  NAV_URL?: string
  AUTH_MODE?: 'access' | 'session'
  COOKIE_DOMAIN?: string
  BETTER_AUTH_SECRET: string
  MEMBER_INITIAL_PASSWORD?: string
  RESEND_API_KEY?: string
  RESEND_FROM?: string
}

function workerIdentity(env: IdentityEnv) {
  return createIdentity({ database: env.AUTH_DB, baseURL: env.AUTH_URL, secret: env.BETTER_AUTH_SECRET,
    cookieDomain: env.COOKIE_DOMAIN,
    canCreateSession: async id => !await env.AUTH_DB.prepare('SELECT user_id FROM member_pending WHERE user_id = ?').bind(id).first(),
  })
}

function legacyHostCookieCleanup(env: IdentityEnv): string | null {
  if (!normalizeCookieDomain(env.COOKIE_DOMAIN, env.AUTH_URL)) return null
  return new URL(env.AUTH_URL).protocol === 'https:'
    ? '__Secure-better-auth.session_token=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax'
    : 'better-auth.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax'
}

function appendSetCookie(response: Response, cookieHeader: string): Response {
  const headers = new Headers(response.headers)
  headers.append('set-cookie', cookieHeader)
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
}

export class IdentityDirectory extends WorkerEntrypoint<IdentityEnv> {
  async getAccountBySession(cookie: string) {
    if (this.env.AUTH_MODE !== 'session' || !cookie || cookie.length > 16384) return null
    const auth = workerIdentity(this.env)
    const session = await auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true } })
    if (!session) return null
    const account = await this.getAccountByEmail(session.user.email)
    return account?.id === session.user.id ? account : null
  }
  async listAccounts(actorId: string) {
    const actor = await this.env.AUTH_DB.prepare(`SELECT role, banned FROM user WHERE id = ?
      AND NOT EXISTS (SELECT 1 FROM member_pending WHERE user_id = user.id)`).bind(actorId).first<{ role: string; banned: number }>()
    if (!actor || actor.banned || actor.role !== 'admin') throw new Error('Administrator required')
    const rows = await this.env.AUTH_DB.prepare(`SELECT id, username, banned OR EXISTS
      (SELECT 1 FROM member_pending WHERE user_id = user.id) AS disabled FROM user ORDER BY username LIMIT 1000`)
      .all<{ id: string; username: string; disabled: number }>()
    return rows.results.map(row => ({ id: row.id, username: row.username, active: !row.disabled }))
  }
  // Service-binding RPC only. No public HTTP route exposes account lookups.
  async getAccountByEmail(email: string) {
    const row = await this.env.AUTH_DB.prepare(
      `SELECT id, username, name, email, role, banned FROM user WHERE email = ? COLLATE NOCASE
        AND NOT EXISTS (SELECT 1 FROM member_pending WHERE user_id = user.id)`,
    ).bind(email).first<{ id: string; username: string; name: string | null; email: string; role: string; banned: number }>()
    if (!row) return null
    const name = row.name?.trim()
    return { id: row.id, username: row.username, ...(name ? { name } : {}), email: row.email, role: row.role, active: !row.banned }
  }
}

export default class IdentityWorker extends WorkerEntrypoint<IdentityEnv> {
  async fetch(request: Request): Promise<Response> {
    return loggedRequest('identity', request, () => this.handle(request))
  }
  private async handle(request: Request): Promise<Response> {
    if (!this.env.AUTH_URL || !this.env.BETTER_AUTH_SECRET || this.env.BETTER_AUTH_SECRET.length < 32) {
      return Response.json({ error: 'identity_not_configured' }, { status: 503, headers: { 'cache-control': 'no-store' } })
    }
    const url = new URL(request.url)
    if (url.origin !== new URL(this.env.AUTH_URL).origin) {
      return new Response('Unknown identity host', { status: 421 })
    }
    let response: Response
    if (url.pathname === '/health') response = Response.json({ status: 'ok', service: 'iteinav-identity' })
    else if (url.pathname === '/navigation') {
      if (this.env.AUTH_MODE === 'session') {
        const cookieDomain = normalizeCookieDomain(this.env.COOKIE_DOMAIN, this.env.AUTH_URL)
        response = Response.json({
          url: `${this.env.AUTH_URL}/sign-in`,
          login_url: `${this.env.AUTH_URL}/`,
          ...(cookieDomain ? { cookie_domain: cookieDomain } : {}),
        })
      } else {
        response = this.env.NAV_URL ? Response.json({ url: `${this.env.NAV_URL}/cdn-cgi/access/logout` }) : Response.json({ url: null })
      }
    }
    else if (url.pathname === '/tokens.css') response = new Response(tokens, { headers: { 'content-type': 'text/css; charset=utf-8' } })
    else if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/.well-known/')) {
      response = await this.handleAuth(request, url)
    } else response = await this.env.ASSETS.fetch(request)
    const secured = new Response(response.body, response)
    secured.headers.set('cache-control', 'no-store')
    secured.headers.set('x-content-type-options', 'nosniff')
    secured.headers.set('referrer-policy', 'no-referrer')
    secured.headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    return secured
  }

  private async handleAuth(request: Request, url: URL): Promise<Response> {
    const auth = workerIdentity(this.env)
    const defer = (promise: Promise<void>) => this.ctx.waitUntil(promise.catch(() => {
      console.warn({ event: 'member_mail_background_failed' })
    }))
    if (url.pathname === '/api/auth/sign-in/username' && request.method === 'POST' && isMemberJson(request)) {
      const body = await memberBody(request, 32768)
      if (!body) return mailError('INVALID_BODY', 400)
      const pending = await pendingLogin(request, this.env, body, defer)
      if (pending) return pending
      const headers = new Headers(request.headers)
      headers.delete('content-length')
      const response = await auth.handler(new Request(request.url, { method: 'POST', headers, body: JSON.stringify(body) }))
      const cleanup = legacyHostCookieCleanup(this.env)
      return cleanup && response.ok && response.headers.getSetCookie().some(v => v.includes('iteinav.session_token='))
        ? appendSetCookie(response, cleanup)
        : response
    }
    if (url.pathname === '/api/auth/sign-out' && request.method === 'POST') {
      const response = await auth.handler(request)
      const cleanup = legacyHostCookieCleanup(this.env)
      return cleanup && response.ok ? appendSetCookie(response, cleanup) : response
    }
    if (!url.pathname.startsWith('/api/auth/iteinav/')) return auth.handler(request)
    if (request.method !== 'POST') return mailError('METHOD_NOT_ALLOWED', 405)
    if (request.headers.get('origin') !== url.origin) return mailError('INVALID_ORIGIN', 403)
    const provision = url.pathname === '/api/auth/iteinav/provision-members'
    const body = await memberBody(request, provision ? 32768 : 1024)
    if (!body) return mailError('INVALID_BODY', 400)
    if (url.pathname === '/api/auth/iteinav/recovery') return startRecovery(request, this.env, body, defer)
    if (url.pathname === '/api/auth/iteinav/complete') return finishMemberMail(request, this.env, body)
    if (!provision) return mailError('NOT_FOUND', 404)

    const session = await auth.api.getSession({ headers: request.headers, query: { disableCookieCache: true } })
    if (!session) return mailError('UNAUTHENTICATED', 401)
    const actor = await this.env.AUTH_DB.prepare(`SELECT id FROM user WHERE id = ? AND role = 'admin' AND COALESCE(banned,0) = 0
      AND NOT EXISTS (SELECT 1 FROM member_pending WHERE user_id = user.id)`).bind(session.user.id).first()
    if (!actor) return mailError('FORBIDDEN', 403)
    const members = memberRoster(body.members)
    if (!members || typeof body.preview !== 'boolean') return mailError('INVALID_ROSTER', 400)
    if (!body.preview && !activationConfigured(this.env)) return mailError('MAIL_UNAVAILABLE', 503)
    return Response.json({ members: await provisionMembers(this.env.AUTH_DB, members, body.preview) })
  }
}
