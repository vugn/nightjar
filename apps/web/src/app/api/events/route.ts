import { NextRequest } from 'next/server'
import { callbacks } from '../../../../../../packages/core/security.ts'
import { snapshot } from '../../../../../../packages/core/snapshot.ts'
import { enforceRateLimit, guardRequest, handleError, ipKey, requireAuth, requireScope } from '../../../lib/http.ts'
import { getRuntime } from '../../../lib/runtime.ts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const rt = await getRuntime()
  const blocked = guardRequest(req, rt)
  if (blocked) return blocked
  try {
    const user = await requireAuth(req, rt)
    await enforceRateLimit(rt.store, 'api:' + ipKey(req, rt), 240)
    const scope = await requireScope(req, rt.store, user.id)
    if (rt.sseListeners >= 150) {
      return new Response(JSON.stringify({ error: 'Too many active listeners.' }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      })
    }

    const encoder = new TextEncoder()
    let onCancel = () => {}

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        rt.sseListeners++
        let closed = false
        let last = ''
        let pushing = false
        let dirty = false
        let unsub = () => {}
        let heartbeat: NodeJS.Timeout | undefined
        let fallbackPoll: NodeJS.Timeout | undefined

        const close = (fromCancel = false) => {
          if (closed) return
          closed = true
          rt.sseListeners = Math.max(0, rt.sseListeners - 1)
          unsub()
          clearInterval(heartbeat)
          clearInterval(fallbackPoll)
          req.signal.removeEventListener('abort', onAbort)
          if (!fromCancel) {
            try {
              controller.close()
            } catch {}
          }
        }
        onCancel = () => close(true)
        const onAbort = () => close(false)

        const push = async () => {
          if (closed) return
          if (pushing) {
            dirty = true
            return
          }
          pushing = true
          try {
            do {
              dirty = false
              if (closed || req.signal.aborted) break
              const session = await rt.store.scope(scope)
              if (!session) {
                close(false)
                return
              }
              const [data, cb] = await Promise.all([
                snapshot(rt.store, scope),
                callbacks(rt.env, rt.store),
              ])
              const next = JSON.stringify({ data, callbacks: cb })
              if (next !== last && !closed) {
                last = next
                controller.enqueue(encoder.encode('data: ' + next + '\n\n'))
              }
            } while (dirty && !closed)
          } catch {
            close(false)
          } finally {
            pushing = false
          }
        }

        unsub = rt.hub.subscribe(scope, () => void push())
        heartbeat = setInterval(() => {
          if (closed || req.signal.aborted) {
            close(false)
            return
          }
          try {
            controller.enqueue(encoder.encode(': heartbeat\n\n'))
          } catch {
            close(false)
          }
        }, 15_000)
        fallbackPoll = setInterval(() => void push(), 5_000)

        req.signal.addEventListener('abort', onAbort)
        void push()
      },
      cancel() {
        onCancel()
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
        Connection: 'keep-alive',
      },
    })
  } catch (err) {
    return handleError(err)
  }
}
