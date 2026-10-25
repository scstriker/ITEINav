import { WorkerEntrypoint } from 'cloudflare:workers'
import { createIdentity } from './auth'
import tokens from '../../itei-design-system/tokens.css'
import { loggedRequest } from '../../shared/requestLog'

export interface IdentityEnv {
  AUTH_DB: D1Database
  ASSETS: Fetcher
  AUTH_URL: string
  NAV_URL?: string
  AUTH_MODE?: 'access' | 'session'
  BETTER_AUTH_SECRET: string
}

export class IdentityDirectory extends WorkerEntrypoint<IdentityEnv> {
  async getAccountBySession(cookie: string) {
    if (this.env.AUTH_MODE !== 'session' || !cookie || cookie.length > 16384) return null
    const auth = createIdentity({ database: this.env.AUTH_DB, baseURL: this.env.AUTH_URL, secret: this.env.BETTER_AUTH_SECRET })
    const session = await auth.api.getSession({ headers: new Headers({ cookie }), query: { disableCookieCache: true } })
    if (!session) return null
    const account = await this.getAccountByEmail(session.user.email)
    return account?.id === session.user.id ? account : null
  }
  async listAccounts(actorId: string) {
    const actor = await this.env.AUTH_DB.prepare('SELECT role, banned FROM user WHERE id = ?').bind(actorId).first<{ role: string; banned: number }>()
    if (!actor || actor.banned || actor.role !== 'admin') throw new Error('Administrator required')
    const rows = await this.env.AUTH_DB.prepare('SELECT id, username, banned FROM user ORDER BY username LIMIT 1000').all<{ id: string; username: string; banned: number }>()
    return rows.results.map(row => ({ id: row.id, username: row.username, active: !row.banned }))
  }
  // Service-binding RPC only. No public HTTP route exposes account lookups.
  async getAccountByEmail(email: string) {
    const row = await this.env.AUTH_DB.prepare(
      'SELECT id, username, email, role, banned FROM user WHERE email = ? COLLATE NOCASE',
    ).bind(email).first<{ id: string; username: string; email: string; role: string; banned: number }>()
    if (!row) return null
    return { id: row.id, username: row.username, email: row.email, role: row.role, active: !row.banned }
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
      response = this.env.AUTH_MODE === 'session'
        ? Response.json({ url: `${this.env.AUTH_URL}/sign-in`, login_url: `${this.env.AUTH_URL}/` })
        : this.env.NAV_URL ? Response.json({ url: `${this.env.NAV_URL}/cdn-cgi/access/logout` }) : Response.json({ url: null })
    }
    else if (url.pathname === '/tokens.css') response = new Response(tokens, { headers: { 'content-type': 'text/css; charset=utf-8' } })
    else if (url.pathname.startsWith('/api/auth/') || url.pathname.startsWith('/.well-known/')) {
      const auth = createIdentity({ database: this.env.AUTH_DB, baseURL: this.env.AUTH_URL, secret: this.env.BETTER_AUTH_SECRET })
      response = await auth.handler(request)
    } else response = await this.env.ASSETS.fetch(request)
    const secured = new Response(response.body, response)
    secured.headers.set('cache-control', 'no-store')
    secured.headers.set('x-content-type-options', 'nosniff')
    secured.headers.set('referrer-policy', 'no-referrer')
    secured.headers.set('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'")
    return secured
  }
}
