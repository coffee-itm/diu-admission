import type { FastifyInstance } from 'fastify'
import type { WebSocket } from 'ws'
import { redisFromUrl } from '../../core/context'

/**
 * Cross-replica fan-out (§17.3): every API replica subscribes to the session and console channels in Valkey and
 * forwards messages to the sockets it holds. No sticky sessions needed.
 */
export const examSockets = new Map<string, Set<{ ws: WebSocket; token: string }>>()
export const consoleSockets = new Map<string, Set<WebSocket>>()

export function addTo<K, V>(map: Map<K, Set<V>>, key: K, v: V) {
  let s = map.get(key)
  if (!s) map.set(key, (s = new Set()))
  s.add(v)
}
export function removeFrom<K, V>(map: Map<K, Set<V>>, key: K, v: V) {
  const s = map.get(key)
  if (!s) return
  s.delete(v)
  if (s.size === 0) map.delete(key)
}

export async function startFanout(app: FastifyInstance) {
  const sub = redisFromUrl(app.ctx.config.VALKEY_URL)
  await sub.psubscribe('diu:ch:sess:*', 'diu:ch:console:*')
  sub.on('pmessage', (_pattern, channel, raw) => {
    try {
      if (channel.startsWith('diu:ch:sess:')) {
        const id = channel.slice('diu:ch:sess:'.length)
        const msg = JSON.parse(raw) as { t: string; except?: string }
        for (const c of examSockets.get(id) ?? []) {
          if (msg.t === 'kicked') {
            if (c.token !== msg.except) {
              c.ws.send(JSON.stringify({ t: 'kicked' }))
              c.ws.close(4001, 'opened elsewhere')
            }
            continue
          }
          const { except: _e, ...out } = msg
          c.ws.send(JSON.stringify(out))
          if (msg.t === 'terminated' || msg.t === 'submitted') c.ws.close(4000, msg.t)
        }
      } else {
        const examId = channel.slice('diu:ch:console:'.length)
        for (const ws of consoleSockets.get(examId) ?? []) ws.send(raw)
      }
    } catch (err) {
      app.log.warn({ err }, 'fanout message dropped')
    }
  })
  return async () => {
    await sub.punsubscribe().catch(() => undefined)
    sub.disconnect()
  }
}
