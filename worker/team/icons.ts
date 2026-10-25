import { readBoundedBody } from '../../shared/boundedBody'
import { isBlockedFetchHostname } from '../lib/pageMetadata'
import { TeamError } from './errors'
import type { IconStorage } from './iconStore'

const maxBytes = 256 * 1024
function rasterType(bytes: Uint8Array): string | null {
  const starts = (...prefix: number[]) => prefix.every((value, index) => bytes[index] === value)
  if (bytes.length < 16) return null
  if (starts(137, 80, 78, 71, 13, 10, 26, 10)) return 'image/png'
  if (starts(255, 216, 255)) return 'image/jpeg'
  if (starts(82, 73, 70, 70) && new TextDecoder().decode(bytes.slice(8, 12)) === 'WEBP') return 'image/webp'
  if (starts(0, 0, 1, 0)) return 'image/x-icon'
  return null
}
async function storeIcon(bucket: IconStorage | undefined, stream: ReadableStream<Uint8Array> | null, declared: string | null) {
  if (!bucket) throw new TeamError(503, 'icons_unavailable', '图标存储尚未配置')
  const bytes = await readBoundedBody(stream, maxBytes)
  if (!bytes) throw new TeamError(413, 'icon_too_large', '图标不能超过 256 KiB')
  const type = rasterType(bytes)
  const mime = declared?.split(';')[0].trim().toLowerCase()
  if (!type || (mime !== type && !(type === 'image/x-icon' && mime === 'image/vnd.microsoft.icon'))) throw new TeamError(415, 'unsupported_icon', '只接受类型匹配的 PNG、JPEG、WebP 或 ICO 图标')
  const id = crypto.randomUUID()
  await bucket.put(id, bytes, { httpMetadata: { contentType: type } })
  return { url: `/api/icons/${id}` }
}
export function uploadIcon(request: Request, bucket?: IconStorage) { return storeIcon(bucket, request.body, request.headers.get('content-type')) }
export async function fetchIcon(raw: unknown, hosts: string, bucket?: IconStorage) {
  let url: URL
  try { url = new URL(String(raw)) } catch { throw new TeamError(422, 'invalid_icon_url', '图标地址无效') }
  // Only deployment-maintainer-approved public hosts. No wildcard, ports, credentials or redirects.
  // DNS for these hosts is a trusted deployment dependency, not user-selected arbitrary egress.
  const allowed = hosts.split(',').map(host => host.trim().toLowerCase()).filter(Boolean)
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isBlockedFetchHostname(url.hostname)
    || !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(url.hostname) || !allowed.includes(url.hostname)) {
    throw new TeamError(422, 'invalid_icon_url', '只允许抓取已配置的可信 HTTPS 图标域名，请改用上传或联系维护者')
  }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(url.href, { redirect: 'manual', signal: controller.signal, headers: { accept: 'image/png,image/jpeg,image/webp,image/x-icon' } })
        if (!response.ok) { await response.body?.cancel(); throw new TeamError(422, 'icon_fetch_failed', '图标无法读取；不允许重定向') }
        return storeIcon(bucket, response.body, response.headers.get('content-type'))
      })(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new TeamError(504, 'icon_timeout', '图标抓取超时，请改用上传')) }, 5000) }),
    ])
  } finally { clearTimeout(timer) }
}
