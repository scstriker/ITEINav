function base64(bytes: Uint8Array) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(binary)
}

export interface IconStorage {
  put(key: string, bytes: Uint8Array, options: { httpMetadata: { contentType: string } }): Promise<unknown>
  get(key: string): Promise<{ body: BodyInit; httpMetadata?: { contentType?: string } } | null>
}

export function iconStorage(env: { DB: D1Database; ICONS?: R2Bucket; ICON_STORAGE?: string }): IconStorage | undefined {
  if (env.ICON_STORAGE === 'd1') return {
    async put(key, bytes, options) {
      return env.DB.prepare('INSERT INTO team_icons (id, content_type, body_base64, created_at) VALUES (?, ?, ?, ?)')
        .bind(key, options.httpMetadata.contentType, base64(bytes), Date.now()).run()
    },
    async get(key) {
      const row = await env.DB.prepare('SELECT content_type, body_base64 FROM team_icons WHERE id = ?').bind(key)
        .first<{ content_type: string; body_base64: string }>()
      return row ? { body: Uint8Array.from(atob(row.body_base64), char => char.charCodeAt(0)), httpMetadata: { contentType: row.content_type } } : null
    },
  }
  if (env.ICON_STORAGE && env.ICON_STORAGE !== 'r2') return undefined
  if (!env.ICONS) return undefined
  const bucket = env.ICONS
  return { put: (key, bytes, options) => bucket.put(key, bytes, options), get: key => bucket.get(key) }
}
