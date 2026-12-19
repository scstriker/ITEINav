import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { admin, jwt, username } from 'better-auth/plugins'
import { oauthProvider } from '@better-auth/oauth-provider'

const MIN_PASSWORD_LENGTH = 8
const MAX_PASSWORD_LENGTH = 128
const COOKIE_DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

export function isValidPassword(password: unknown): password is string {
  return typeof password === 'string' && password.length >= MIN_PASSWORD_LENGTH &&
    password.length <= MAX_PASSWORD_LENGTH && /[A-Za-z]/.test(password) && /[0-9]/.test(password)
}

export function normalizeCookieDomain(cookieDomain: string | undefined, baseURL: string): string | undefined {
  if (cookieDomain === undefined) return undefined
  const trimmed = cookieDomain.trim().toLowerCase()
  if (!trimmed) return undefined
  const root = trimmed.startsWith('.') ? trimmed.slice(1) : trimmed
  if (!COOKIE_DOMAIN_PATTERN.test(root) || /^\d+(?:\.\d+)+$/.test(root)) {
    throw new Error(`Invalid COOKIE_DOMAIN "${cookieDomain}"`)
  }
  const baseHostname = new URL(baseURL).hostname.toLowerCase()
  if (baseHostname !== root && !baseHostname.endsWith(`.${root}`)) {
    throw new Error(`COOKIE_DOMAIN "${cookieDomain}" does not match AUTH_URL hostname "${baseHostname}"`)
  }
  return `.${root}`
}

export interface IdentityOptions {
  database: BetterAuthOptions['database']
  baseURL: string
  secret: string
  cookieDomain?: string
  canCreateSession?: (userId: string) => Promise<boolean>
}

export function identityConfig(options: IdentityOptions) {
  const cookieDomain = normalizeCookieDomain(options.cookieDomain, options.baseURL)
  return {
    database: options.database,
    baseURL: options.baseURL,
    secret: options.secret,
    trustedOrigins: [new URL(options.baseURL).origin],
    advanced: {
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      ...(cookieDomain ? {
        cookiePrefix: 'iteinav',
        crossSubDomainCookies: { enabled: true, domain: cookieDomain },
      } : {}),
    },
    session: { cookieCache: { enabled: false }, expiresIn: 8 * 60 * 60 },
    databaseHooks: options.canCreateSession ? { session: { create: { before: async session =>
      (await options.canCreateSession!(session.userId)) ? undefined : false,
    } } } : undefined,
    rateLimit: {
      enabled: true, storage: 'database', window: 60, max: 100,
      customRules: { '/sign-in/username': { window: 60, max: 5 }, '/admin/*': { window: 60, max: 30 } },
    },
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: MIN_PASSWORD_LENGTH, maxPasswordLength: MAX_PASSWORD_LENGTH },
    hooks: { before: createAuthMiddleware(async ctx => {
      let password: unknown
      switch (ctx.path) {
        case '/admin/create-user':
          password = ctx.body?.password
          if (password === undefined) return
          break
        case '/admin/set-user-password':
        case '/change-password':
        case '/reset-password':
          password = ctx.body?.newPassword
          break
        default:
          return
      }
      if (!isValidPassword(password)) {
        throw new APIError('BAD_REQUEST', { code: 'INVALID_PASSWORD', message: '密码须为 8 至 128 位，且至少包含一个英文字母和一个数字。' })
      }
    }) },
    disabledPaths: ['/token', '/sign-in/email', '/is-username-available'],
    plugins: [
      username({ immutableUsername: true }),
      admin(),
      jwt({ jwks: { keyPairConfig: { alg: 'ES256' } }, disableSettingJwtHeader: true }),
      oauthProvider({
        loginPage: '/sign-in', consentPage: '/consent',
        scopes: ['openid', 'profile', 'email'],
        grantTypes: ['authorization_code'],
        allowDynamicClientRegistration: false,
        clientPrivileges: ({ user }) => user?.role === 'admin',
        // Access consumes email from the ID token; keep it scope-bound.
        customIdTokenClaims: ({ user, scopes }) => scopes.includes('email')
          ? { email: user.email, email_verified: user.emailVerified } : {},
      }),
    ],
  } satisfies BetterAuthOptions
}

export function createIdentity(options: IdentityOptions) {
  return betterAuth(identityConfig(options))
}
