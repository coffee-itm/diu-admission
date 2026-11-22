import { del, get, set } from 'idb-keyval'
import { ApiError } from '@diu/api-client'
import type { ServerMessage } from '@diu/schemas'
import { hmacSigner } from './crypto'

export type OutMessage =
  | { t: 'answer'; qid: string; opt: string | null; timeMs: number }
  | { t: 'flag'; qid: string; on: boolean }
  | { t: 'nav'; index: number }
  | { t: 'event'; type: string; clientTs: number; data: Record<string, unknown> }
  | { t: 'hb'; clientTs: number; focused: boolean; visible: boolean; fullscreen: boolean }

export type ChannelStatus = 'connecting' | 'online' | 'offline' | 'fallback'
interface Pending {
  seq: number
  p: string
  mac: string
}
interface OfflineEntry {
  offlineAt: number
  onlineAt: number
  events: Array<{ type: string; at: number }>
}

export interface ChannelOptions {
  sessionId: string
  sessionKey: string
  deviceId: string
  serverLastSeq: number
  getToken: () => string | null
  onServer: (m: ServerMessage) => void
  onStatus: (s: ChannelStatus, pending: number) => void
  restFlush: (messages: Array<{ p: string; mac: string }>) => Promise<{ acks: number[]; messages: ServerMessage[] }>
  /** The session's true status. REST 410 is ambiguous (the server says "ended" for submitted, expired and terminated alike). */
  fetchStatus?: () => Promise<string>
  wsUrl?: string
}

const HEARTBEAT_MS = 5000

/**
 * The exam channel (§5.3, §10.3, §11.4): every state change is a signed, seq-numbered message. Unacked messages
 * live in IndexedDB and are replayed after reconnect (server ignores seq ≤ lastSeq). Offline periods are logged
 * (HMAC-chained) and reported on reconnect. Falls back to REST when WebSockets are blocked.
 */
export class ExamChannel {
  private sign!: (p: string) => Promise<string>
  private ready: Promise<void>
  private markReady!: () => void
  private seq = 0
  private pending: Pending[] = []
  private ws: WebSocket | null = null
  private status: ChannelStatus = 'connecting'
  private chain: Promise<unknown> = Promise.resolve()
  private failures = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private hbTimer: ReturnType<typeof setInterval> | null = null
  private restTimer: ReturnType<typeof setInterval> | null = null
  private offlineSince: number | null = null
  private offlineEvents: Array<{ type: string; at: number }> = []
  private offlineLog: OfflineEntry[] = []
  private closed = false
  private paused = false
  private pausedRest = false
  private deferred410: ApiError | null = null // a REST 410 that raced a submit: the submit's own result decides first
  private readonly qKey: string
  private readonly seqKey: string
  private readonly logKey: string

  constructor(private readonly o: ChannelOptions) {
    this.qKey = `diu.q.${o.sessionId}`
    this.seqKey = `diu.seq.${o.sessionId}`
    this.logKey = `diu.ol.${o.sessionId}`
    this.ready = new Promise((r) => (this.markReady = r))
  }

  get pendingCount() {
    return this.pending.length
  }
  get currentStatus() {
    return this.status
  }

  async start() {
    this.sign = await hmacSigner(this.o.sessionKey)
    const [storedQ, storedSeq, storedLog] = await Promise.all([
      get<Pending[]>(this.qKey),
      get<number>(this.seqKey),
      get<OfflineEntry[]>(this.logKey),
    ]).catch(() => [undefined, undefined, undefined] as const)
    this.pending = (storedQ ?? []).filter((m) => m.seq > this.o.serverLastSeq)
    this.seq = Math.max(this.o.serverLastSeq, storedSeq ?? 0, ...this.pending.map((m) => m.seq))
    this.offlineLog = storedLog ?? []
    this.markReady()
    window.addEventListener('online', this.onOnline)
    window.addEventListener('offline', this.onOffline)
    this.hbTimer = setInterval(() => this.heartbeat(), HEARTBEAT_MS)
    this.connect()
  }

  stop() {
    this.closed = true
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('offline', this.onOffline)
    if (this.hbTimer) clearInterval(this.hbTimer)
    if (this.restTimer) clearInterval(this.restTimer)
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.ws?.close()
  }

  /** Silences the heartbeat and REST timers (a final submit is in flight and must not race a 410 from them). */
  pause() {
    if (this.paused || this.closed) return
    this.paused = true
    this.pausedRest = !!this.restTimer
    if (this.hbTimer) clearInterval(this.hbTimer)
    this.hbTimer = null
    if (this.restTimer) clearInterval(this.restTimer)
    this.restTimer = null
  }

  /** Undoes `pause()` (the submit failed and the exam goes on). */
  resume() {
    if (!this.paused || this.closed) return
    this.paused = false
    if (this.deferred410) {
      // The submit failed after a 410 raced it: the session did end, so resolve the true outcome now.
      const err = this.deferred410
      this.deferred410 = null
      return void this.resolveEnded(err)
    }
    this.hbTimer = setInterval(() => this.heartbeat(), HEARTBEAT_MS)
    // enterFallback() may already have started a timer while paused; never stack a second one.
    if (this.pausedRest && this.status !== 'online' && !this.restTimer)
      this.restTimer = setInterval(() => void this.restSend([]), 3000)
    this.pausedRest = false
  }

  /** Queues, signs and (if connected) sends a message. Ordering is preserved. */
  send(m: OutMessage) {
    this.chain = this.chain
      .then(async () => {
        await this.ready
        const seq = ++this.seq
        const p = JSON.stringify({ ...m, seq })
        const msg = { seq, p, mac: await this.sign(p) }
        if (m.t !== 'hb') {
          this.pending.push(msg)
          void this.persist()
        }
        if (this.offlineSince && m.t === 'event') this.offlineEvents.push({ type: m.type, at: Date.now() })
        if (this.ws?.readyState === WebSocket.OPEN && this.status === 'online')
          this.ws.send(JSON.stringify({ p: msg.p, mac: msg.mac }))
        else if (this.restTimer && this.status !== 'online' && m.t === 'hb') await this.restSend([msg])
        this.emitStatus()
      })
      .catch((err) => {
        // Never leave the chain rejected: later messages (and submit) must still go through.
        console.error('exam channel send failed', err)
      })
    return this.chain
  }

  /** Signed copies of everything not yet acknowledged (sent with the final submit). */
  async drain(): Promise<Array<{ p: string; mac: string }>> {
    await this.chain.catch(() => undefined)
    return this.pending.map(({ p, mac }) => ({ p, mac }))
  }

  async clear() {
    this.pending = []
    await Promise.all([del(this.qKey), del(this.seqKey), del(this.logKey)]).catch(() => undefined)
  }

  private persist() {
    return Promise.all([
      set(this.qKey, this.pending),
      set(this.seqKey, this.seq),
      set(this.logKey, this.offlineLog),
    ]).catch(() => undefined)
  }

  private emitStatus() {
    this.o.onStatus(this.status, this.pending.length)
  }
  private setStatus(s: ChannelStatus) {
    if (s === 'offline' && this.offlineSince === null) this.offlineSince = Date.now()
    if ((s === 'online' || s === 'fallback') && this.offlineSince !== null) {
      this.offlineLog.push({
        offlineAt: this.offlineSince,
        onlineAt: Date.now(),
        events: this.offlineEvents.slice(0, 500),
      })
      this.offlineSince = null
      this.offlineEvents = []
      void this.persist()
    }
    this.status = s
    this.emitStatus()
  }

  private onOnline = () => {
    if (this.status !== 'online') this.connect(true)
  }
  private onOffline = () => {
    this.setStatus('offline')
    this.ws?.close()
  }

  private heartbeat() {
    if (this.paused) return
    if (this.status !== 'online' && this.status !== 'fallback' && !(this.status === 'offline' && this.restTimer)) return
    void this.send({
      t: 'hb',
      clientTs: Date.now(),
      focused: document.hasFocus(),
      visible: document.visibilityState === 'visible',
      fullscreen: !!document.fullscreenElement,
    })
  }

  private wsUrl() {
    if (this.o.wsUrl) return this.o.wsUrl
    // VITE_WS_BASE: direct WS origin when HTTP goes through a same-origin proxy that cannot upgrade (Vercel rewrites).
    const base = (import.meta.env.VITE_WS_BASE ?? import.meta.env.VITE_API_BASE) as string | undefined
    if (base?.startsWith('http')) return base.replace(/^http/, 'ws') + '/ws'
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${base ?? '/v1'}/ws`
  }

  private connect(immediate = false) {
    if (this.closed) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    const go = () => {
      if (this.closed) return
      const token = this.o.getToken()
      if (!token) return this.scheduleReconnect()
      let ws: WebSocket
      try {
        ws = new WebSocket(this.wsUrl())
      } catch {
        return this.scheduleReconnect()
      }
      this.ws = ws
      ws.onopen = async () => {
        let offlineLog: { entries: OfflineEntry[]; mac: string } | undefined
        if (this.offlineLog.length) {
          const entries = this.offlineLog.slice(-100)
          offlineLog = { entries, mac: await this.sign(JSON.stringify(entries)) }
        }
        ws.send(
          JSON.stringify({
            t: 'hello',
            sessionId: this.o.sessionId,
            token,
            deviceId: this.o.deviceId,
            lastSeq: this.seq,
            ...(offlineLog ? { offlineLog } : {}),
          }),
        )
      }
      ws.onmessage = (ev) => {
        let m: ServerMessage
        try {
          m = JSON.parse(String(ev.data)) as ServerMessage
        } catch {
          return
        }
        if (m.t === 'welcome') {
          this.failures = 0
          if (this.restTimer) clearInterval(this.restTimer)
          this.restTimer = null
          this.offlineLog = []
          this.pending = this.pending.filter((x) => x.seq > m.lastSeq)
          this.setStatus('online')
          for (const x of this.pending) ws.send(JSON.stringify({ p: x.p, mac: x.mac }))
          void this.persist()
        } else if (m.t === 'ack') {
          this.pending = this.pending.filter((x) => x.seq > m.seq)
          void this.persist()
          this.emitStatus()
        }
        this.o.onServer(m)
      }
      ws.onclose = (ev) => {
        if (this.ws !== ws) return
        this.ws = null
        if (this.closed || ev.code === 4001 || ev.code === 4000 || ev.code === 4410) return
        this.failures++
        if (this.failures >= 3 && navigator.onLine) this.enterFallback()
        else this.setStatus('offline')
        this.scheduleReconnect()
      }
    }
    if (immediate) go()
    else go()
  }

  private scheduleReconnect() {
    if (this.closed || this.deferred410) return
    const delay = Math.min(10_000, 1000 * 2 ** Math.min(this.failures, 4)) * (0.8 + Math.random() * 0.4)
    this.reconnectTimer = setTimeout(() => this.connect(), delay)
  }

  /** WebSockets blocked (proxy/firewall) but the network works: switch to signed REST batches. */
  private enterFallback() {
    if (this.status === 'fallback') return
    this.setStatus('fallback')
    if (this.restTimer) clearInterval(this.restTimer)
    this.restTimer = setInterval(() => void this.restSend([]), 3000)
  }

  private async restSend(extra: Pending[]) {
    const batch = [...this.pending, ...extra.filter((e) => !this.pending.some((p) => p.seq === e.seq))]
      .sort((a, b) => a.seq - b.seq)
      .slice(0, 200)
    if (batch.length === 0 || this.paused || this.closed) return
    try {
      const r = await this.o.restFlush(batch.map(({ p, mac }) => ({ p, mac })))
      const maxAck = Math.max(0, ...r.acks)
      this.pending = this.pending.filter((x) => x.seq > maxAck)
      void this.persist()
      for (const m of r.messages) this.o.onServer(m)
      if (this.status === 'offline')
        this.setStatus('fallback') // the network works again: heartbeats resume
      else this.emitStatus()
    } catch (err) {
      if (err instanceof ApiError && err.status === 410) {
        if (this.paused) {
          // A submit is in flight: do not announce an ambiguous "ended". Go quiet; submit success ends the exam,
          // and resume() (submit failed) resolves this.
          this.deferred410 = err
          for (const t of [this.hbTimer, this.restTimer]) if (t) clearInterval(t)
          this.hbTimer = this.restTimer = null
          if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
          this.reconnectTimer = null
        } else await this.resolveEnded(err)
      } else if (err instanceof ApiError && err.status === 409) {
        // Finalizing/busy: the server is reachable, keep the batch pending and retry on the next tick.
        if (this.status === 'offline') this.setStatus('fallback')
      } else this.setStatus('offline')
    }
  }

  /** The server already ended the session: stop talking, then surface the true outcome like a WS frame. */
  private async resolveEnded(err: ApiError) {
    this.stop()
    let status: string | null = err.code === 'SESSION_EXPIRED' ? 'expired' : null
    // SESSION_TERMINATED is sent for every non-active status, so ask what actually happened.
    if (!status) status = (await this.o.fetchStatus?.().catch(() => null)) ?? null
    this.o.onServer(
      status === 'expired' || status === 'submitted'
        ? { t: 'submitted', reason: status }
        : { t: 'terminated', reason: err.message },
    )
  }
}
