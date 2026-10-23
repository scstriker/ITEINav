export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}
export async function api<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store',
    ...(body === undefined ? {} : { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })
  if (!response.headers.get('content-type')?.includes('application/json')) throw new ApiError(response.status, 'session_required', '登录已过期，请重新登录')
  const result = await response.json() as { code: string; msg?: string; data: T }
  if (!response.ok) throw new ApiError(response.status, result.code, result.msg || '请求失败，请稍后重试')
  return result.data as T
}
export function errorMessage(error: unknown): string { return `错误：${error instanceof Error ? error.message : '网络请求失败，请稍后重试'}` }
