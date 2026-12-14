import { constantTimeEqual, hashPassword } from 'better-auth/crypto'
import { readBoundedBody } from '../../shared/boundedBody'
import { memberEmail, memberUsername } from './memberProvision'

export interface MemberMailEnv {
  AUTH_DB: D1Database
  BETTER_AUTH_SECRET: string
  MEMBER_INITIAL_PASSWORD?: string
  RESEND_API_KEY?: string
  RESEND_FROM?: string
}

type Purpose = 'activation' | 'recovery'
type MailUser = { id: string; email: string }
type Defer = (promise: Promise<void>) => void
const MINUTE = 60_000
const CODE_LIFETIME = 10 * MINUTE
const CODE_ATTEMPTS = 5
const encoder = new TextEncoder()
const recoverableEmail = `(u.emailVerified = 1 OR u.role = 'user' AND EXISTS
  (SELECT 1 FROM member_recovery_allowed r WHERE r.user_id = u.id AND r.email = u.email))`

export const mailConfigured = (env: MemberMailEnv) => Boolean(env.RESEND_API_KEY && env.RESEND_FROM)
export const activationConfigured = (env: MemberMailEnv) => mailConfigured(env) && Boolean(env.MEMBER_INITIAL_PASSWORD)
export const mailError = (code: string, status: number) => Response.json({ code }, { status })

export const isMemberJson = (request: Pick<Request, 'headers'>) =>
  request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json'

export async function memberBody(request: Pick<Request, 'headers' | 'body'>, maxBytes = 1024) {
  if (!isMemberJson(request)) return null
  const bytes = await readBoundedBody(request.body, maxBytes)
  if (!bytes) return null
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch { return null }
}

async function digest(env: MemberMailEnv, ...parts: string[]) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.BETTER_AUTH_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(JSON.stringify(parts)))
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function takeRate(env: MemberMailEnv, scope: string, value: string, limit: number, window = MINUTE) {
  const now = Date.now()
  const key = await digest(env, 'mail-rate', scope, value)
  const [result] = await env.AUTH_DB.batch([
    env.AUTH_DB.prepare(`INSERT INTO member_mail_rate (key, attempts, expires_at) VALUES (?1, 1, ?3)
      ON CONFLICT(key) DO UPDATE SET
        attempts = CASE WHEN expires_at <= ?2 THEN 1 ELSE attempts + 1 END,
        expires_at = CASE WHEN expires_at <= ?2 THEN ?3 ELSE expires_at END
      WHERE expires_at <= ?2 OR attempts < ?4`).bind(key, now, now + window, limit),
    env.AUTH_DB.prepare('DELETE FROM member_mail_rate WHERE expires_at <= ?').bind(now),
  ])
  return result.meta.changes === 1
}

function ipOf(request: Request) { return request.headers.get('cf-connecting-ip') || 'unknown' }

async function sendCode(env: MemberMailEnv, recipient: string, code: string, purpose: Purpose, id: string) {
  const action = purpose === 'activation' ? '激活账号' : '重置密码'
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': `iteinav/${purpose}/${id}` },
      body: JSON.stringify({ from: env.RESEND_FROM, to: [recipient], subject: `ITEINav ${action}验证码`,
        text: `你的 ITEINav ${action}验证码为 ${code}，10 分钟内有效。请在原页面输入验证码并设置新密码。如未发起此操作，可忽略此邮件。` }),
      signal: AbortSignal.timeout(10_000),
    })
    await response.body?.cancel()
    if (response.ok) return
    console.warn({ event: 'member_mail_rejected', purpose, status: response.status })
  } catch { console.warn({ event: 'member_mail_unavailable', purpose }) }
}

async function issueChallenge(env: MemberMailEnv, purpose: Purpose, user: MailUser, id: string) {
  const now = Date.now()
  const code = crypto.randomUUID().slice(0, 8)
  const secret = await digest(env, 'mail-code', purpose, id, code)
  const result = await env.AUTH_DB.prepare(`INSERT INTO member_mail_challenge (user_id, id, purpose, email, digest, issued_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET id=excluded.id, purpose=excluded.purpose, email=excluded.email,
      digest=excluded.digest, issued_at=excluded.issued_at, expires_at=excluded.expires_at, attempts=0, completed_by=NULL
    WHERE member_mail_challenge.issued_at < excluded.issued_at`)
    .bind(user.id, id, purpose, user.email, secret, now, now + CODE_LIFETIME).run()
  if (result.meta.changes) await sendCode(env, user.email, code, purpose, id)
}

export async function pendingLogin(request: Request, env: MemberMailEnv, body: Record<string, unknown>, defer: Defer): Promise<Response | null> {
  const username = memberUsername(body.username)
  if (!username) return null
  const user = await env.AUTH_DB.prepare(`SELECT u.id, u.email, u.banned FROM "user" u
    JOIN member_pending p ON p.user_id = u.id WHERE u.username = ? COLLATE NOCASE`).bind(username).first<MailUser & { banned: number }>()
  if (!user) return null
  const origin = new URL(request.url).origin
  if (request.headers.get('origin') !== origin) return mailError('INVALID_ORIGIN', 403)
  if (!await takeRate(env, 'activation-ip', ipOf(request), 20) || !await takeRate(env, 'activation-user', username, 5)) return mailError('TRY_LATER', 429)
  const password = body.password
  if (!activationConfigured(env) || user.banned || typeof password !== 'string' || password.length > 128 ||
    !constantTimeEqual(await digest(env, 'initial-password', password), await digest(env, 'initial-password', env.MEMBER_INITIAL_PASSWORD!))) {
    return mailError('INVALID_USERNAME_OR_PASSWORD', 401)
  }
  if (!await takeRate(env, 'activation-send', username, 1)) return mailError('TRY_LATER', 429)
  const challenge = crypto.randomUUID()
  defer(issueChallenge(env, 'activation', user, challenge))
  return Response.json({ activation: true, challenge })
}

export async function startRecovery(request: Request, env: MemberMailEnv, body: Record<string, unknown>, defer: Defer) {
  if (!mailConfigured(env)) return mailError('MAIL_UNAVAILABLE', 503)
  const email = memberEmail(body.email)
  if (!email) return mailError('INVALID_EMAIL', 400)
  if (!await takeRate(env, 'recovery-ip', ipOf(request), 20) || !await takeRate(env, 'recovery-email', email, 1)) return mailError('TRY_LATER', 429)
  const challenge = crypto.randomUUID()
  defer(env.AUTH_DB.prepare(`SELECT u.id, u.email FROM "user" u WHERE u.email = ? COLLATE NOCASE
    AND ${recoverableEmail} AND COALESCE(u.banned, 0) = 0
    AND NOT EXISTS (SELECT 1 FROM member_pending p WHERE p.user_id = u.id)
    AND EXISTS (SELECT 1 FROM "account" a WHERE a.userId = u.id AND a.providerId = 'credential')`).bind(email).first<MailUser>()
    .then(user => user ? issueChallenge(env, 'recovery', user, challenge) : undefined))
  return Response.json({ challenge })
}

export async function finishMemberMail(request: Request, env: MemberMailEnv, body: Record<string, unknown>) {
  if (!mailConfigured(env)) return mailError('MAIL_UNAVAILABLE', 503)
  const { challenge, purpose, newPassword } = body
  const code = typeof body.code === 'string' ? body.code.trim().toLowerCase() : ''
  if (typeof challenge !== 'string' || !/^[0-9a-f-]{36}$/.test(challenge) || !/^[0-9a-f]{8}$/.test(code) ||
    (purpose !== 'activation' && purpose !== 'recovery')) return mailError('INVALID_CODE', 400)
  if (typeof newPassword !== 'string' || newPassword.length < 15 || newPassword.length > 128 || newPassword === env.MEMBER_INITIAL_PASSWORD) {
    return mailError('INVALID_PASSWORD', 400)
  }
  if (!await takeRate(env, 'complete-ip', ipOf(request), 25)) return mailError('TRY_LATER', 429)
  const db = env.AUTH_DB
  const expected = await digest(env, 'mail-code', purpose, challenge, code)
  const proof = await db.prepare(`UPDATE member_mail_challenge SET attempts = attempts + 1
    WHERE id = ? AND purpose = ? AND expires_at > ? AND attempts < ? AND completed_by IS NULL
    RETURNING digest`).bind(challenge, purpose, Date.now(), CODE_ATTEMPTS).first<{ digest: string }>()
  if (!proof || !constantTimeEqual(expected, proof.digest)) return mailError('INVALID_CODE', 400)

  const hashed = await hashPassword(newPassword)
  const claimed = crypto.randomUUID()
  const now = new Date().toISOString()
  const claimedUser = 'SELECT user_id FROM member_mail_challenge WHERE completed_by = ?'
  const [result] = await db.batch([
    db.prepare(`UPDATE member_mail_challenge AS c SET completed_by = ?
      WHERE c.id = ? AND c.purpose = ? AND c.digest = ? AND c.expires_at > ? AND c.completed_by IS NULL
      AND EXISTS (SELECT 1 FROM "user" u WHERE u.id=c.user_id AND u.email=c.email AND COALESCE(u.banned,0)=0
        AND (c.purpose='activation' AND EXISTS (SELECT 1 FROM member_pending p WHERE p.user_id=u.id)
          OR c.purpose='recovery' AND ${recoverableEmail} AND NOT EXISTS (SELECT 1 FROM member_pending p WHERE p.user_id=u.id)
            AND EXISTS (SELECT 1 FROM "account" a WHERE a.userId=u.id AND a.providerId='credential')))`)
      .bind(claimed, challenge, purpose, expected, Date.now()),
    db.prepare(`UPDATE "account" SET password = ?, updatedAt = ? WHERE providerId = 'credential' AND userId IN (${claimedUser})`)
      .bind(hashed, now, claimed),
    db.prepare(`INSERT INTO "account" (id, accountId, providerId, userId, password, createdAt, updatedAt)
      SELECT ?, c.user_id, 'credential', c.user_id, ?, ?, ? FROM member_mail_challenge c
      WHERE c.completed_by = ? AND c.purpose = 'activation'
        AND NOT EXISTS (SELECT 1 FROM "account" WHERE userId=c.user_id AND providerId='credential')`)
      .bind(crypto.randomUUID(), hashed, now, now, claimed),
    db.prepare(`UPDATE "user" SET emailVerified = 1, updatedAt = ? WHERE id IN (${claimedUser})`).bind(now, claimed),
    db.prepare(`DELETE FROM "session" WHERE userId IN (${claimedUser})`).bind(claimed),
    db.prepare(`DELETE FROM member_recovery_allowed WHERE user_id IN (${claimedUser})`).bind(claimed),
    db.prepare(`DELETE FROM member_pending WHERE user_id IN (${claimedUser})`).bind(claimed),
    db.prepare('DELETE FROM member_mail_challenge WHERE completed_by = ?').bind(claimed),
  ])
  return result.meta.changes ? Response.json({ status: true }) : mailError('INVALID_CODE', 400)
}
