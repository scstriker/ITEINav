import { afterEach, describe, expect, test, vi } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync } from 'node:fs'
import vm from 'node:vm'
import { getMigrations } from 'better-auth/db/migration'
import { createIdentity, identityConfig } from '../src/auth'

vi.mock('cloudflare:workers', () => ({
  WorkerEntrypoint: class WorkerEntrypoint<Env = unknown> {
    ctx: ExecutionContext
    env: Env
    constructor(ctx: ExecutionContext, env: Env) {
      this.ctx = ctx
      this.env = env
    }
  },
}))
vi.mock('../../itei-design-system/tokens.css', () => ({ default: ':root {}' }))

const { default: IdentityWorker, IdentityDirectory } = await import('../src/index')

const SECRET = 'test-only-identity-secret-with-at-least-32-characters'
const BASE_HTTPS = 'https://nav.sensor-cloud.org'
const databases: DatabaseSync[] = []
afterEach(() => { for (const db of databases.splice(0)) db.close() })

function createSqliteD1() {
  const sqlite = new DatabaseSync(':memory:')
  databases.push(sqlite)
  const migrationsDir = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(migrationsDir).filter(name => name.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file, migrationsDir), 'utf8'))
  }
  const normalizeBinding = (value: unknown) => {
    if (value === undefined) return null
    if (typeof value === 'boolean') return value ? 1 : 0
    if (value instanceof Date) return value.toISOString()
    return value
  }
  const returnsRows = (sql: string) => /^\s*(SELECT|PRAGMA|WITH)\b|\bRETURNING\b/i.test(sql)
  function prepare(sql: string, bindings: unknown[] = []) {
    const execute = () => sqlite.prepare(sql)
    const bound = () => bindings.map(normalizeBinding) as never[]
    return {
      sql,
      bindings,
      bind: (...values: unknown[]) => prepare(sql, values),
      async all() {
        if (returnsRows(sql)) {
          return { results: execute().all(...bound()), success: true, meta: {} }
        }
        const result = execute().run(...bound())
        return { results: [], success: true, meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } }
      },
      async first() {
        return execute().get(...bound()) ?? null
      },
      async run() {
        const result = execute().run(...bound())
        return { success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } }
      },
    }
  }
  const db = {
    prepare,
    async exec(sql: string) {
      sqlite.exec(sql)
      return { count: 1, duration: 0 }
    },
    async batch(items: ReturnType<typeof prepare>[]) {
      sqlite.exec('BEGIN IMMEDIATE')
      try {
        const results = []
        for (const item of items) {
          const stmt = sqlite.prepare(item.sql)
          const bound = item.bindings.map(normalizeBinding) as never[]
          if (returnsRows(item.sql)) {
            results.push({ success: true, results: stmt.all(...bound), meta: {} })
          } else {
            const result = stmt.run(...bound)
            results.push({ success: true, results: [], meta: { changes: Number(result.changes), last_row_id: Number(result.lastInsertRowid) } })
          }
        }
        sqlite.exec('COMMIT')
        return results
      } catch (error) {
        sqlite.exec('ROLLBACK')
        throw error
      }
    },
  }
  return { db: db as unknown as D1Database, sqlite }
}

async function createAuthFixture(options: { baseURL?: string; cookieDomain?: string } = {}) {
  const database = new DatabaseSync(':memory:')
  databases.push(database)
  const configOptions = {
    database,
    baseURL: options.baseURL ?? BASE_HTTPS,
    secret: SECRET,
    ...(options.cookieDomain !== undefined ? { cookieDomain: options.cookieDomain } : {}),
  }
  const migrations = await getMigrations(identityConfig(configOptions))
  await migrations.runMigrations()
  return createIdentity(configOptions)
}

function createWorker(envOverrides: Record<string, unknown> = {}) {
  const { db, sqlite } = createSqliteD1()
  const waitUntilPromises: Promise<unknown>[] = []
  const ctx = {
    waitUntil(promise: Promise<unknown>) { waitUntilPromises.push(promise) },
    passThroughOnException() {},
  } as unknown as ExecutionContext
  const env = {
    AUTH_DB: db,
    ASSETS: { fetch: async () => new Response('not found', { status: 404 }) } as unknown as Fetcher,
    AUTH_URL: BASE_HTTPS,
    AUTH_MODE: 'session' as const,
    BETTER_AUTH_SECRET: SECRET,
    ...envOverrides,
  }
  return {
    worker: new IdentityWorker(ctx, env as never),
    directory: new IdentityDirectory(ctx, env as never),
    env,
    sqlite,
    waitUntilPromises,
  }
}

async function seedWorkerUser(env: { AUTH_DB: D1Database; AUTH_URL: string; BETTER_AUTH_SECRET: string; COOKIE_DOMAIN?: string }, overrides: { name?: string; email?: string; username?: string; password?: string; role?: 'user' | 'admin' } = {}) {
  const auth = createIdentity({
    database: env.AUTH_DB,
    baseURL: env.AUTH_URL,
    secret: env.BETTER_AUTH_SECRET,
    cookieDomain: env.COOKIE_DOMAIN,
  })
  return auth.api.createUser({
    body: {
      name: overrides.name ?? '测试成员',
      email: overrides.email ?? 'member@sensor-cloud.org',
      password: overrides.password ?? 'Member12',
      role: overrides.role ?? 'user',
      data: { username: overrides.username ?? 'member' },
    },
  })
}

describe('Slice 1: cross-subdomain session cookie (COOKIE_DOMAIN) and iteinav prefix', () => {
  test('sets __Secure-iteinav.session_token with Domain=.sensor-cloud.org, HttpOnly, Secure, SameSite=Lax and verifies via getSession', async () => {
    const auth = await createAuthFixture({ baseURL: BASE_HTTPS, cookieDomain: '.sensor-cloud.org' })
    const { user } = await auth.api.createUser({
      body: { name: '测试成员', email: 'member@sensor-cloud.org', password: 'Member12', data: { username: 'member' } },
    })

    const login = await auth.handler(new Request(`${BASE_HTTPS}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify({ username: 'member', password: 'Member12' }),
    }))
    expect(login.status).toBe(200)

    const setCookies = login.headers.getSetCookie()
    const sessionCookieHeader = setCookies.find(header => header.startsWith('__Secure-iteinav.session_token='))
    expect(sessionCookieHeader).toBeDefined()
    expect(sessionCookieHeader).toMatch(/;\s*Domain=\.sensor-cloud\.org(?:;|$)/i)
    expect(sessionCookieHeader).toMatch(/;\s*HttpOnly(?:;|$)/i)
    expect(sessionCookieHeader).toMatch(/;\s*Secure(?:;|$)/i)
    expect(sessionCookieHeader).toMatch(/;\s*SameSite=Lax(?:;|$)/i)

    const cookiePair = sessionCookieHeader!.split(';')[0]
    const session = await auth.api.getSession({ headers: new Headers({ cookie: cookiePair }), query: { disableCookieCache: true } })
    expect(session?.user.id).toBe(user.id)
    expect(session?.user.email).toBe('member@sensor-cloud.org')
  })

  test('omitting cookieDomain preserves default better-auth host-only cookie without Domain attribute', async () => {
    const auth = await createAuthFixture({ baseURL: BASE_HTTPS })
    await auth.api.createUser({
      body: { name: '测试成员', email: 'member@sensor-cloud.org', password: 'Member12', data: { username: 'member' } },
    })

    const login = await auth.handler(new Request(`${BASE_HTTPS}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify({ username: 'member', password: 'Member12' }),
    }))
    expect(login.status).toBe(200)

    const setCookies = login.headers.getSetCookie()
    const sessionCookieHeader = setCookies.find(header => header.startsWith('__Secure-better-auth.session_token='))
    expect(sessionCookieHeader).toBeDefined()
    expect(sessionCookieHeader).not.toMatch(/;\s*Domain=/i)
  })

  test('rejects invalid or mismatched cookieDomain relative to baseURL', () => {
    const database = new DatabaseSync(':memory:')
    databases.push(database)
    const invalidDomains = [
      '.evil.com',
      'evil.com',
      '.evil-sensor-cloud.org',
      '.sensor-cloud.org.evil.com',
      '.org',
      '..sensor-cloud.org',
      'sensor-cloud.org.',
      'nav.sensor-cloud.org/path',
    ]
    for (const cookieDomain of invalidDomains) {
      expect(() => identityConfig({ database, baseURL: BASE_HTTPS, secret: SECRET, cookieDomain } as never)).toThrow()
    }
  })

  test('/navigation in session mode exposes cookie_domain only when COOKIE_DOMAIN is configured', async () => {
    const withDomain = createWorker({ COOKIE_DOMAIN: ' .Sensor-Cloud.Org ' })
    const resWith = await withDomain.worker.fetch(new Request(`${BASE_HTTPS}/navigation`))
    expect(resWith.status).toBe(200)
    expect(await resWith.json()).toEqual({
      url: `${BASE_HTTPS}/sign-in`,
      login_url: `${BASE_HTTPS}/`,
      cookie_domain: '.sensor-cloud.org',
    })

    const withoutDomain = createWorker()
    const resWithout = await withoutDomain.worker.fetch(new Request(`${BASE_HTTPS}/navigation`))
    expect(resWithout.status).toBe(200)
    const bodyWithout = await resWithout.json()
    expect(bodyWithout).toEqual({
      url: `${BASE_HTTPS}/sign-in`,
      login_url: `${BASE_HTTPS}/`,
    })
    expect('cookie_domain' in bodyWithout).toBe(false)
  })
})

describe('Slice 2: legacy host-only cookie cleanup on sign-in and sign-out', () => {
  test('appends host-only __Secure-better-auth.session_token Max-Age=0 cleanup on HTTPS sign-in and sign-out when COOKIE_DOMAIN is set', async () => {
    const { worker, env } = createWorker({ COOKIE_DOMAIN: '.sensor-cloud.org' })
    await seedWorkerUser(env)

    const login = await worker.fetch(new Request(`${BASE_HTTPS}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, 'cf-connecting-ip': '192.0.2.1' },
      body: JSON.stringify({ username: 'member', password: 'Member12' }),
    }))
    expect(login.status).toBe(200)
    expect(login.headers.get('cache-control')).toBe('no-store')

    const loginCookies = login.headers.getSetCookie()
    const newSessionCookie = loginCookies.find(h => h.startsWith('__Secure-iteinav.session_token='))
    const legacyCleanupCookie = loginCookies.find(h => h.startsWith('__Secure-better-auth.session_token=;'))
    expect(newSessionCookie).toBeDefined()
    expect(newSessionCookie).toMatch(/;\s*Domain=\.sensor-cloud\.org(?:;|$)/i)
    expect(legacyCleanupCookie).toBe('__Secure-better-auth.session_token=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax')
    expect(legacyCleanupCookie).not.toMatch(/;\s*Domain=/i)

    const sessionCookiePair = newSessionCookie!.split(';')[0]
    const logout = await worker.fetch(new Request(`${BASE_HTTPS}/api/auth/sign-out`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, cookie: sessionCookiePair, 'cf-connecting-ip': '192.0.2.1' },
      body: '{}',
    }))
    expect(logout.status).toBe(200)
    const logoutCookies = logout.headers.getSetCookie()
    expect(logoutCookies.some(h => h.startsWith('__Secure-iteinav.session_token=') && /Max-Age=0/i.test(h) && /;\s*Domain=\.sensor-cloud\.org(?:;|$)/i.test(h))).toBe(true)
    expect(logoutCookies).toContain('__Secure-better-auth.session_token=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax')
  })

  test('uses non-Secure legacy cookie cleanup header when AUTH_URL is http://', async () => {
    const httpBase = 'http://nav.sensor-cloud.org'
    const { worker, env } = createWorker({ AUTH_URL: httpBase, COOKIE_DOMAIN: '.sensor-cloud.org' })
    await seedWorkerUser(env)

    const login = await worker.fetch(new Request(`${httpBase}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: httpBase, 'cf-connecting-ip': '192.0.2.2' },
      body: JSON.stringify({ username: 'member', password: 'Member12' }),
    }))
    expect(login.status).toBe(200)
    const loginCookies = login.headers.getSetCookie()
    expect(loginCookies.some(h => h.startsWith('iteinav.session_token='))).toBe(true)
    expect(loginCookies).toContain('better-auth.session_token=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax')
  })

  test('does not emit legacy cleanup header when COOKIE_DOMAIN is unset or when sign-in fails', async () => {
    const noDomain = createWorker()
    await seedWorkerUser(noDomain.env)

    const loginNoDomain = await noDomain.worker.fetch(new Request(`${BASE_HTTPS}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, 'cf-connecting-ip': '192.0.2.3' },
      body: JSON.stringify({ username: 'member', password: 'Member12' }),
    }))
    expect(loginNoDomain.status).toBe(200)
    expect(loginNoDomain.headers.getSetCookie().filter(h => /Max-Age=0/i.test(h))).toHaveLength(0)

    const withDomain = createWorker({ COOKIE_DOMAIN: '.sensor-cloud.org' })
    await seedWorkerUser(withDomain.env)
    const failedLogin = await withDomain.worker.fetch(new Request(`${BASE_HTTPS}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, 'cf-connecting-ip': '192.0.2.4' },
      body: JSON.stringify({ username: 'member', password: 'WrongPassword123' }),
    }))
    expect(failedLogin.status).toBe(401)
    expect(failedLogin.headers.getSetCookie()).toHaveLength(0)
  })
})

describe('Slice 3: IdentityDirectory returns user.name', () => {
  test('getAccountByEmail and getAccountBySession return trimmed real Chinese name', async () => {
    const { worker, directory, env, sqlite } = createWorker({ COOKIE_DOMAIN: '.sensor-cloud.org' })
    const { user } = await seedWorkerUser(env, { name: '  测试成员  ', email: 'member@sensor-cloud.org', username: 'member' })

    const byEmail = await directory.getAccountByEmail('MEMBER@sensor-cloud.org')
    expect(byEmail).toEqual({
      id: user.id,
      username: 'member',
      name: '测试成员',
      email: 'member@sensor-cloud.org',
      role: 'user',
      active: true,
    })

    const login = await worker.fetch(new Request(`${BASE_HTTPS}/api/auth/sign-in/username`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: BASE_HTTPS, 'cf-connecting-ip': '192.0.2.5' },
      body: JSON.stringify({ username: 'member', password: 'Member12' }),
    }))
    expect(login.status).toBe(200)
    const sessionCookie = login.headers.getSetCookie().find(h => h.startsWith('__Secure-iteinav.session_token='))!.split(';')[0]

    const bySession = await directory.getAccountBySession(sessionCookie)
    expect(bySession).toEqual(byEmail)

    // Banned user still reports active: false via both getAccountByEmail and getAccountBySession (feeding downstream 403 account_disabled gates)
    sqlite.prepare('UPDATE "user" SET banned = 1 WHERE id = ?').run(user.id)
    expect(await directory.getAccountByEmail('member@sensor-cloud.org')).toMatchObject({
      id: user.id,
      name: '测试成员',
      active: false,
    })
    expect(await directory.getAccountBySession(sessionCookie)).toMatchObject({
      id: user.id,
      name: '测试成员',
      active: false,
    })
  })

  test('omits name when empty or whitespace-only and returns null for pending members', async () => {
    const { directory, env, sqlite } = createWorker()
    const { user } = await seedWorkerUser(env, { name: '占位名', email: 'blank@sensor-cloud.org', username: 'blankname' })
    sqlite.prepare('UPDATE "user" SET name = ? WHERE id = ?').run('   ', user.id)

    const account = await directory.getAccountByEmail('blank@sensor-cloud.org')
    expect(account).toEqual({
      id: user.id,
      username: 'blankname',
      email: 'blank@sensor-cloud.org',
      role: 'user',
      active: true,
    })
    expect('name' in account!).toBe(false)

    sqlite.prepare('INSERT INTO member_pending (user_id) VALUES (?)').run(user.id)
    expect(await directory.getAccountByEmail('blank@sensor-cloud.org')).toBeNull()
  })
})

function runSignInScript(options: {
  pageUrl: string
  signInResponse?: Record<string, unknown>
  navigationResponse?: Record<string, unknown>
}) {
  const scriptSource = readFileSync(new URL('../public/sign-in.js', import.meta.url), 'utf8')
  const page = new URL(options.pageUrl)
  const assignedUrls: string[] = []
  const fetchCalls: Array<{ url: string; body?: Record<string, unknown> }> = []
  const listeners = new Map<string, Array<(event: unknown) => void>>()

  const makeElement = (id: string) => ({
    id,
    hidden: false,
    disabled: false,
    className: '',
    textContent: '',
    elements: { password: { value: '' } },
    reset() {},
    focus() {},
    querySelector: () => ({ disabled: false, focus() {} }),
    addEventListener(type: string, fn: (event: unknown) => void) {
      listeners.set(`${id}:${type}`, [...(listeners.get(`${id}:${type}`) ?? []), fn])
    },
  })

  const elements: Record<string, ReturnType<typeof makeElement>> = {
    '#login': makeElement('#login'),
    '#recovery': makeElement('#recovery'),
    '#complete': makeElement('#complete'),
    '#status': makeElement('#status'),
    '#show-recovery': makeElement('#show-recovery'),
    '#show-login': makeElement('#show-login'),
    '#login-note': makeElement('#login-note'),
  }

  const sandbox = {
    URL,
    URLSearchParams,
    FormData: class {
      entries() {
        return [['username', 'member'], ['password', 'Member12']][Symbol.iterator]()
      }
      [Symbol.iterator]() {
        return this.entries()
      }
    },
    location: {
      href: page.href,
      origin: page.origin,
      protocol: page.protocol,
      hostname: page.hostname,
      search: page.search,
      assign(target: string) {
        assignedUrls.push(target)
      },
    },
    document: {
      querySelector(selector: string) {
        return elements[selector] ?? null
      },
    },
    fetch: async (url: string, init?: { body?: string }) => {
      const parsedBody = init?.body ? JSON.parse(init.body) as Record<string, unknown> : undefined
      fetchCalls.push({ url, body: parsedBody })
      if (url === '/api/auth/sign-in/username') {
        return { ok: true, status: 200, json: async () => options.signInResponse ?? { user: { role: 'user' } } }
      }
      if (url === '/navigation') {
        return {
          ok: true,
          status: 200,
          json: async () => options.navigationResponse ?? {
            url: `${page.origin}/sign-in`,
            login_url: `${page.origin}/`,
            cookie_domain: '.sensor-cloud.org',
          },
        }
      }
      throw new Error(`Unexpected fetch: ${url}`)
    },
  }

  vm.runInNewContext(scriptSource, sandbox, { filename: 'public/sign-in.js' })

  async function submitLogin() {
    const handlers = listeners.get('#login:submit') ?? []
    expect(handlers.length).toBeGreaterThan(0)
    handlers[0]({ preventDefault() {}, currentTarget: elements['#login'] })
    await new Promise(resolve => setTimeout(resolve, 15))
  }

  return { submitLogin, assignedUrls, fetchCalls, status: elements['#status'] }
}

describe('Slice 4: safe return_to redirect in public/sign-in.js', () => {
  test('strips return_to from oauth_query and redirects to allowed HTTPS subdomain', async () => {
    const returnTo = 'https://annual.sensor-cloud.org/reports?tab=1#summary'
    const run = runSignInScript({
      pageUrl: `${BASE_HTTPS}/sign-in?return_to=${encodeURIComponent(returnTo)}`,
    })
    await run.submitLogin()

    const signInCall = run.fetchCalls.find(call => call.url === '/api/auth/sign-in/username')
    expect(signInCall?.body).toEqual({ username: 'member', password: 'Member12' })
    expect(run.assignedUrls).toEqual([returnTo])
  })

  test('preserves genuine OIDC oauth_query while stripping only return_to', async () => {
    const mixed = runSignInScript({
      pageUrl: `${BASE_HTTPS}/sign-in?client_id=abc&return_to=${encodeURIComponent('https://annual.sensor-cloud.org/')}&state=xyz`,
      signInResponse: { redirect: true, url: 'https://oidc.example.com/callback?code=1' },
    })
    await mixed.submitLogin()
    expect(mixed.fetchCalls[0].body).toMatchObject({ oauth_query: 'client_id=abc&state=xyz' })
    expect(mixed.assignedUrls).toEqual(['https://oidc.example.com/callback?code=1'])

    const pureOidc = runSignInScript({
      pageUrl: `${BASE_HTTPS}/sign-in?client_id=abc&sig=a%2Bb%20c`,
      signInResponse: { redirect: true, url: 'https://oidc.example.com/callback?code=2' },
    })
    await pureOidc.submitLogin()
    expect(pureOidc.fetchCalls[0].body).toMatchObject({ oauth_query: 'client_id=abc&sig=a%2Bb%20c' })
  })

  test('allows exact same-origin return_to even without cookie_domain', async () => {
    const target = `${BASE_HTTPS}/admin.html?tab=members`
    const run = runSignInScript({
      pageUrl: `${BASE_HTTPS}/sign-in?return_to=${encodeURIComponent(target)}`,
      navigationResponse: { url: `${BASE_HTTPS}/sign-in`, login_url: `${BASE_HTTPS}/` },
    })
    await run.submitLogin()
    expect(run.assignedUrls).toEqual([target])
  })

  test('rejects unsafe, cross-origin, non-HTTPS, credentialed, or spoofed-suffix return_to and falls back to navigation.login_url', async () => {
    const rejected = [
      'https://evil-sensor-cloud.org/',
      'https://sensor-cloud.org.evil.com/',
      'https://sensor-cloud.org/',
      'http://annual.sensor-cloud.org/',
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      '//evil.com/path',
      '//annual.sensor-cloud.org/path',
      '/relative-path',
      'https://user:pass@annual.sensor-cloud.org/',
      'https://annual.sensor-cloud.org@evil.com/',
      'https://annual.sensor-cloud.org\\@evil.com/',
      'https://annual.sensor-cloud.org:8443/',
    ]
    for (const badReturnTo of rejected) {
      const run = runSignInScript({
        pageUrl: `${BASE_HTTPS}/sign-in?return_to=${encodeURIComponent(badReturnTo)}`,
      })
      await run.submitLogin()
      expect(run.assignedUrls, `return_to=${badReturnTo}`).toEqual([`${BASE_HTTPS}/`])
    }

    // Without cookie_domain, even valid HTTPS subdomain must fall back to login_url
    const withoutCookieDomain = runSignInScript({
      pageUrl: `${BASE_HTTPS}/sign-in?return_to=${encodeURIComponent('https://annual.sensor-cloud.org/')}`,
      navigationResponse: { url: `${BASE_HTTPS}/sign-in`, login_url: `${BASE_HTTPS}/` },
    })
    await withoutCookieDomain.submitLogin()
    expect(withoutCookieDomain.assignedUrls).toEqual([`${BASE_HTTPS}/`])

    // On http:// sign-in page, cross-subdomain https:// redirect is also rejected
    const httpSignIn = runSignInScript({
      pageUrl: `http://nav.sensor-cloud.org/sign-in?return_to=${encodeURIComponent('https://annual.sensor-cloud.org/')}`,
      navigationResponse: {
        url: 'http://nav.sensor-cloud.org/sign-in',
        login_url: 'http://nav.sensor-cloud.org/',
        cookie_domain: '.sensor-cloud.org',
      },
    })
    await httpSignIn.submitLogin()
    expect(httpSignIn.assignedUrls).toEqual(['http://nav.sensor-cloud.org/'])
  })
})
