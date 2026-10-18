import { beforeAll, expect, test } from 'vitest'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'
import { handleDemo } from '../src/app'

let signingKey: CryptoKey
let keys: ReturnType<typeof createLocalJWKSet>
beforeAll(async () => {
  const pair = await generateKeyPair('RS256')
  signingKey = pair.privateKey
  keys = createLocalJWKSet({ keys: [{ ...await exportJWK(pair.publicKey), kid: 'access-test', alg: 'RS256' }] })
})
const member = { id: 'member-1', username: 'member', email: 'member@example.com', role: 'user', active: true }
const env = {
  APP_KIND: 'web' as const, PUBLIC_ORIGIN: 'https://web.example.com',
  ACCESS_TEAM_DOMAIN: 'test-team.cloudflareaccess.com', ACCESS_AUD: 'web-audience',
  IDENTITY: { getAccountByEmail: async (email: string) => email === member.email ? member : null },
}
async function assertion(overrides: Record<string, unknown> = {}) {
  return new SignJWT({ email: member.email, type: 'app', ...overrides }).setProtectedHeader({ alg: 'RS256', kid: 'access-test' })
    .setSubject('access-subject').setIssuer('https://test-team.cloudflareaccess.com')
    .setAudience('web-audience').setIssuedAt().setExpirationTime('5m').sign(signingKey)
}
test('AC-004: unsigned identity headers cannot access either sample app', async () => {
  const response = await handleDemo(new Request('https://web.example.com/api/me', {
    headers: { 'cf-access-authenticated-user-email': member.email, 'x-role': 'admin' },
  }), env, keys)
  expect(response.status).toBe(401)
})

test('AC-004: a verified Access assertion resolves the current account from the identity service', async () => {
  const response = await handleDemo(new Request('https://web.example.com/api/me', {
    headers: { 'cf-access-jwt-assertion': await assertion(), 'x-role': 'admin' },
  }), env, keys)
  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ id: 'member-1', username: 'member', role: 'user', app: 'web' })
  expect(response.headers.get('cache-control')).toBe('no-store')
})

test('AC-004: bad signatures, audience, issuer and expired assertions are refused', async () => {
  const tokens = [
    'not.a.jwt',
    await new SignJWT({ email: member.email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: 'access-test' })
      .setSubject('member').setIssuer('https://evil.example.com').setAudience('web-audience').setIssuedAt().setExpirationTime('5m').sign(signingKey),
    await new SignJWT({ email: member.email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: 'access-test' })
      .setSubject('member').setIssuer('https://test-team.cloudflareaccess.com').setAudience('agent-audience').setIssuedAt().setExpirationTime('5m').sign(signingKey),
    await new SignJWT({ email: member.email, type: 'app' }).setProtectedHeader({ alg: 'RS256', kid: 'access-test' })
      .setSubject('member').setIssuer('https://test-team.cloudflareaccess.com').setAudience('web-audience').setIssuedAt().setExpirationTime(1).sign(signingKey),
    await assertion({ type: 'service' }),
  ]
  for (const token of tokens) {
    const response = await handleDemo(new Request('https://web.example.com/api/me', { headers: { 'cf-access-jwt-assertion': token } }), env, keys)
    expect(response.status).toBe(401)
  }
})

test('AC-002: missing or disabled accounts are refused even with an unexpired Access assertion', async () => {
  for (const account of [null, { ...member, active: false }]) {
    const response = await handleDemo(new Request('https://web.example.com/api/me', { headers: { 'cf-access-jwt-assertion': await assertion() } }),
      { ...env, IDENTITY: { getAccountByEmail: async () => account } }, keys)
    expect(response.status).toBe(403)
  }
})

test('AC-004: current admin role is required for the admin probe and dependency outages fail closed', async () => {
  const request = () => new Request('https://web.example.com/api/admin', { headers: { 'cf-access-jwt-assertion': '' } })
  const authenticated = request()
  authenticated.headers.set('cf-access-jwt-assertion', await assertion())
  expect((await handleDemo(authenticated, env, keys)).status).toBe(403)
  expect((await handleDemo(authenticated, { ...env, IDENTITY: { getAccountByEmail: async () => ({ ...member, role: 'admin' }) } }, keys)).status).toBe(200)
  expect((await handleDemo(authenticated, { ...env, IDENTITY: { getAccountByEmail: async () => { throw new Error('outage') } } }, keys)).status).toBe(503)
})

test('AC-009 local prerequisite: Agent SSE emits data and stops after account disablement', async () => {
  let active = true
  const response = await handleDemo(new Request('https://web.example.com/events', { headers: { 'cf-access-jwt-assertion': await assertion() } }),
    { ...env, APP_KIND: 'agent', IDENTITY: { getAccountByEmail: async () => ({ ...member, active }) } }, keys)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toContain('text/event-stream')
  const reader = response.body!.getReader()
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: message')
  active = false
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('event: revoked')
  expect((await reader.read()).done).toBe(true)
})
