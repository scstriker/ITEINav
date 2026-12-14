export interface MemberInput { username: string; name: string; email: string }

export const memberUsername = (value: unknown) =>
  typeof value === 'string' && /^[a-z0-9_]{3,30}$/i.test(value.trim()) ? value.trim().toLowerCase() : null

export const memberEmail = (value: unknown) =>
  typeof value === 'string' && value.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
    ? value.trim().toLowerCase() : null

export function memberRoster(value: unknown): MemberInput[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 50) return null
  const members: MemberInput[] = []
  const usernames = new Set<string>()
  const emails = new Set<string>()
  for (const row of value) {
    if (!row || typeof row !== 'object') return null
    const username = memberUsername(row.username)
    const email = memberEmail(row.email)
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!username || !email || !name || name.length > 80 || usernames.has(username) || emails.has(email)) return null
    usernames.add(username)
    emails.add(email)
    members.push({ username, name, email })
  }
  return members
}

export async function provisionMembers(db: D1Database, members: MemberInput[], preview: boolean) {
  const matches = await db.prepare(`SELECT json_extract(i.value,'$.username') AS requested,
      u.username, u.email, u.role, p.user_id IS NOT NULL AS pending
    FROM json_each(?) i JOIN "user" u ON u.username = json_extract(i.value,'$.username') COLLATE NOCASE
      OR u.email = json_extract(i.value,'$.email') COLLATE NOCASE
    LEFT JOIN member_pending p ON u.id = p.user_id`).bind(JSON.stringify(members))
    .all<{ requested: string; username: string | null; email: string; role: string; pending: number }>()
  const results = members.map(({ username, email }) => {
    const rows = matches.results.filter(row => row.requested === username)
    const row = rows[0]
    if (!row) return { username, status: 'new' }
    const matchesMember = rows.length === 1 && row.username?.toLowerCase() === username && row.email.toLowerCase() === email && row.role === 'user'
    return { username, status: matchesMember ? (row.pending ? 'pending' : 'existing') : 'conflict' }
  })
  if (preview || results.some(row => row.status === 'conflict')) return results
  const candidates = JSON.stringify(members.flatMap((member, index) => results[index].status === 'new' ? [{ ...member, id: crypto.randomUUID() }] : []))
  const existing = members.filter((_, index) => results[index].status === 'existing')
  // Roster approval only enables mail proof for the exact current address of a matched member.
  const allowRecovery = existing.length ? db.prepare(`INSERT INTO member_recovery_allowed (user_id, email)
    SELECT u.id, u.email FROM json_each(?) i JOIN "user" u ON u.username=json_extract(i.value,'$.username') COLLATE NOCASE
      AND u.email=json_extract(i.value,'$.email') COLLATE NOCASE
    WHERE u.role='user' AND COALESCE(u.banned,0)=0 AND u.emailVerified=0
      AND NOT EXISTS (SELECT 1 FROM member_pending p WHERE p.user_id=u.id)
    ON CONFLICT(user_id) DO UPDATE SET email=excluded.email`).bind(JSON.stringify(existing)) : null
  if (candidates === '[]') {
    if (allowRecovery) await allowRecovery.run()
    return results
  }
  const now = new Date().toISOString()
  // Keep every new user and its activation gate in one D1 transaction. The write rechecks the preview against current data.
  const [inserted] = await db.batch<{ username: string }>([
    db.prepare(`WITH incoming AS (SELECT json_extract(value,'$.id') id, json_extract(value,'$.name') name,
        json_extract(value,'$.email') email, json_extract(value,'$.username') username FROM json_each(?1))
      INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt, username, displayUsername, role, banned)
      SELECT i.id, i.name, i.email, 0, ?2, ?2, i.username, i.username, 'user', 0 FROM incoming i
      WHERE NOT EXISTS (SELECT 1 FROM "user" u WHERE u.username=i.username COLLATE NOCASE OR u.email=i.email COLLATE NOCASE)
      RETURNING username`).bind(candidates, now),
    db.prepare(`INSERT INTO member_pending (user_id) SELECT u.id FROM "user" u
      JOIN json_each(?) i ON json_extract(i.value,'$.id') = u.id`).bind(candidates),
    ...(allowRecovery ? [allowRecovery] : []),
  ])
  const created = new Set(inserted.results.map(row => row.username))
  return results.map(row => row.status !== 'new' ? row : { ...row, status: created.has(row.username) ? 'created' : 'conflict' })
}
