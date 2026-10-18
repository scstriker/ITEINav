type CheckAccess = () => Promise<boolean>

export function eventStream(request: Request, allowed: CheckAccess): Response {
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false
  let detach = () => {}
  const stop = () => { stopped = true; clearTimeout(timer); detach() }
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const abort = () => { if (!stopped) { stop(); controller.close() } }
      request.signal.addEventListener('abort', abort, { once: true })
      detach = () => request.signal.removeEventListener('abort', abort)
      let count = 0
      const tick = async () => {
        const active = await allowed()
        if (stopped) return
        const event = active ? 'message' : 'revoked'
        controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify({ sequence: ++count, text: active ? '测试流消息' : '会话已失效' })}\n\n`))
        if (!active || count >= 60) { stop(); controller.close() }
        else timer = setTimeout(tick, 1000)
      }
      if (request.signal.aborted) abort()
      else void tick()
    },
    cancel() { stop() },
  })
  return new Response(stream, { headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store' } })
}

export function webSocket(request: Request, allowed: CheckAccess): Response {
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
    return new Response('WebSocket required', { status: 426, headers: { 'cache-control': 'no-store' } })
  }
  const [client, server] = Object.values(new WebSocketPair())
  server.accept()
  let closed = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const close = (code = 1008, reason = 'Session revoked') => {
    if (closed) return
    closed = true
    clearTimeout(timer)
    server.close(code, reason)
  }
  const check = async () => {
    if (!await allowed()) close()
    else if (!closed) timer = setTimeout(check, 1000)
  }
  server.addEventListener('message', async (event) => {
    if (closed) return
    if (!await allowed()) { close(); return }
    if (closed) return
    if (typeof event.data !== 'string' || event.data.length > 4096) { close(1009, 'Text limit is 4096'); return }
    server.send(JSON.stringify({ text: `测试回复：${event.data}` }))
  })
  server.addEventListener('close', () => close(1000, 'Closed'))
  server.addEventListener('error', () => close(1011, 'Socket error'))
  timer = setTimeout(check, 1000)
  return new Response(null, { status: 101, webSocket: client, headers: { 'cache-control': 'no-store' } })
}
