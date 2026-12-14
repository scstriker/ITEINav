export interface RequestContext { requestId: string; actorId?: string; objectId?: number }

const routes = new Set([
  '/', '/logout', '/health', '/navigation', '/api/me', '/api/apps',
  ...['catalog', 'export', 'members', 'apps', 'categories', 'radar-issues', 'reorder', 'import', 'import/preview', 'icons', 'icons/fetch'].map(path => `/api/admin/${path}`),
  ...['sign-in/username', 'get-session', 'sign-out', 'jwks', '.well-known/openid-configuration',
    'oauth2/authorize', 'oauth2/token', 'oauth2/userinfo', 'oauth2/end-session',
    'admin/create-user', 'admin/list-users', 'admin/set-role', 'admin/ban-user', 'admin/unban-user',
    'admin/set-user-password', 'admin/revoke-user-sessions', 'iteinav/recovery', 'iteinav/complete',
    'iteinav/provision-members'].map(path => `/api/auth/${path}`),
])
function routeName(path: string) {
  if (routes.has(path)) return path
  if (/^\/api\/admin\/(apps|categories|radar-issues)\/\d+$/.test(path)) return path.replace(/\d+$/, ':id')
  if (/^\/api\/icons\/[a-f0-9-]{36}$/.test(path)) return '/api/icons/:id'
  if (path.startsWith('/assets/')) return '/assets/:file'
  if (/^\/(sign-in|admin|logout)(\.html|\.js|\.css)?$/.test(path) || ['/tokens.css', '/itei-logo.png'].includes(path)) return 'identity-assets'
  return 'other'
}

/** No headers, query strings, bodies, error text or user-controlled path segments. */
export async function loggedRequest(service: string, request: Request, run: (context: RequestContext) => Promise<Response>) {
  const context: RequestContext = { requestId: crypto.randomUUID() }
  const started = Date.now()
  let response: Response
  try { response = await run(context) }
  catch { response = Response.json({ error: 'service_unavailable' }, { status: 503, headers: { 'cache-control': 'no-store' } }) }
  const result = new Response(response.body, response)
  result.headers.set('x-request-id', context.requestId)
  console.info({ service, request_id: context.requestId, route: routeName(new URL(request.url).pathname),
    method: ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'PATCH'].includes(request.method) ? request.method : 'OTHER',
    status: response.status, duration_ms: Math.max(0, Date.now() - started), ...(context.actorId ? { actor_id: context.actorId } : {}),
    ...(context.objectId === undefined ? {} : { object_id: context.objectId }),
  })
  return result
}
