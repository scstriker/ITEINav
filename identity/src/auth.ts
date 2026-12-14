import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { admin, jwt, username } from 'better-auth/plugins'
import { oauthProvider } from '@better-auth/oauth-provider'

export interface IdentityOptions {
  database: BetterAuthOptions['database']
  baseURL: string
  secret: string
  canCreateSession?: (userId: string) => Promise<boolean>
}

export function identityConfig(options: IdentityOptions) {
  return {
    database: options.database,
    baseURL: options.baseURL,
    secret: options.secret,
    trustedOrigins: [new URL(options.baseURL).origin],
    advanced: { disableOriginCheck: false, ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },
    session: { cookieCache: { enabled: false }, expiresIn: 8 * 60 * 60 },
    databaseHooks: options.canCreateSession ? { session: { create: { before: async session =>
      (await options.canCreateSession!(session.userId)) ? undefined : false,
    } } } : undefined,
    rateLimit: {
      enabled: true, storage: 'database', window: 60, max: 100,
      customRules: { '/sign-in/username': { window: 60, max: 5 }, '/admin/*': { window: 60, max: 30 } },
    },
    emailAndPassword: { enabled: true, disableSignUp: true },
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
