import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '@diu/api-client'
import type { ServerMessage } from '@diu/schemas'
import { ExamChannel, type ChannelStatus } from './channel'

function make(
  restFlush: (m: Array<{ p: string; mac: string }>) => Promise<{ acks: number[]; messages: ServerMessage[] }>,
  fetchStatus?: () => Promise<string>,
) {
  const statuses: ChannelStatus[] = []
  const server: ServerMessage[] = []
  const ch = new ExamChannel({
    sessionId: `s-${Math.random()}`,
    sessionKey: 'k'.repeat(32),
    deviceId: 'd',
    serverLastSeq: 0,
    getToken: () => null, // no WebSocket: the channel only reconnects on a timer
    onServer: (m) => server.push(m),
    onStatus: (s) => statuses.push(s),
    restFlush,
    fetchStatus,
  })
  return { ch, statuses, server }
}
// Test seam: the REST fallback internals.
type Internals = {
  status: ChannelStatus
  restSend(extra: unknown[]): Promise<void>
  closed: boolean
  restTimer: unknown
  hbTimer: unknown
}
const inner = (ch: ExamChannel) => ch as unknown as Internals

const seed = async (ch: ExamChannel) => {
  await ch.start()
  inner(ch).status = 'fallback'
  await ch.send({ t: 'answer', qid: 'q1', opt: 'a', timeMs: 5 })
}

describe('REST fallback status (D-15)', () => {
  const open: ExamChannel[] = []
  afterEach(() => {
    open.splice(0).forEach((c) => c.stop())
  })

  it('goes offline after a failed send and back to fallback after a successful one', async () => {
    let fail = true
    const { ch } = make(async () => {
      if (fail) throw new ApiError(0, 'NETWORK', 'Network error')
      return { acks: [1], messages: [] }
    })
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(ch.currentStatus).toBe('offline')
    fail = false
    await inner(ch).restSend([])
    expect(ch.currentStatus).toBe('fallback')
    expect(ch.pendingCount).toBe(0)
  })

  it('keeps the batch pending and stays in fallback on 409', async () => {
    const { ch } = make(async () => {
      throw new ApiError(409, 'CONFLICT', 'Session is busy')
    })
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(ch.currentStatus).toBe('fallback')
    expect(ch.pendingCount).toBe(1)
  })

  it('delivers a terminated message and stops the channel on 410 SESSION_TERMINATED', async () => {
    const { ch, server } = make(
      async () => {
        throw new ApiError(410, 'SESSION_TERMINATED', 'This exam session has ended')
      },
      async () => 'terminated',
    )
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(server).toEqual([{ t: 'terminated', reason: 'This exam session has ended' }])
    expect(inner(ch).closed).toBe(true)
  })

  it('410 SESSION_TERMINATED while the session is actually submitted -> onServer({t:submitted})', async () => {
    const { ch, server } = make(
      async () => {
        throw new ApiError(410, 'SESSION_TERMINATED', 'This exam session has ended')
      },
      async () => 'submitted',
    )
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(server).toEqual([{ t: 'submitted', reason: 'submitted' }])
    expect(inner(ch).closed).toBe(true)
  })

  it('410 SESSION_TERMINATED while the session is actually expired -> submitted (expired)', async () => {
    const { ch, server } = make(
      async () => {
        throw new ApiError(410, 'SESSION_TERMINATED', 'This exam session has ended')
      },
      async () => 'expired',
    )
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(server).toEqual([{ t: 'submitted', reason: 'expired' }])
  })

  it('falls back to terminated on 410 when the status lookup fails', async () => {
    const { ch, server } = make(
      async () => {
        throw new ApiError(410, 'SESSION_TERMINATED', 'This exam session has ended')
      },
      async () => {
        throw new ApiError(0, 'NETWORK', 'Network error')
      },
    )
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(server).toEqual([{ t: 'terminated', reason: 'This exam session has ended' }])
  })

  // A PATCH already in flight when a submit pauses the channel (D-23).
  const racedPause = (fetchStatus: () => Promise<string>) => {
    const holder: { ch?: ExamChannel } = {}
    const made = make(async () => {
      holder.ch!.pause()
      throw new ApiError(410, 'SESSION_TERMINATED', 'This exam session has ended')
    }, fetchStatus)
    holder.ch = made.ch
    return made
  }

  it('410 while paused is deferred (D-23)', async () => {
    const { ch, server } = racedPause(async () => 'submitted')
    open.push(ch)
    await seed(ch)
    inner(ch).restTimer = setInterval(() => undefined, 60_000)
    await inner(ch).restSend([])
    expect(server).toEqual([])
    expect(inner(ch).hbTimer).toBeNull()
    expect(inner(ch).restTimer).toBeNull()
    expect(inner(ch).closed).toBe(false)
  })

  it('resume after a deferred 410 resolves the outcome (D-23)', async () => {
    const { ch, server } = racedPause(async () => 'submitted')
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    // Held back while paused: nothing reported, channel still open (old code resolved it here already).
    await new Promise((r) => setTimeout(r, 20))
    expect(server).toEqual([])
    expect(inner(ch).closed).toBe(false)
    ch.resume()
    await vi.waitFor(() => expect(server).toEqual([{ t: 'submitted', reason: 'submitted' }]))
    expect(inner(ch).closed).toBe(true)
    expect(inner(ch).hbTimer).toBeNull()
  })

  it('resume after a deferred 410 falls back to terminated when the lookup fails (D-23)', async () => {
    const { ch, server } = racedPause(async () => {
      throw new ApiError(0, 'NETWORK', 'Network error')
    })
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    // Held back while paused: nothing reported, channel still open (old code resolved it here already).
    await new Promise((r) => setTimeout(r, 20))
    expect(server).toEqual([])
    expect(inner(ch).closed).toBe(false)
    ch.resume()
    await vi.waitFor(() => expect(server).toEqual([{ t: 'terminated', reason: 'This exam session has ended' }]))
    expect(inner(ch).closed).toBe(true)
  })

  it('pause() silences REST sends and timers; resume() restores them', async () => {
    const flush = vi.fn(async () => ({ acks: [1], messages: [] as ServerMessage[] }))
    const { ch } = make(flush)
    open.push(ch)
    await seed(ch)
    ch.pause()
    expect(inner(ch).hbTimer).toBeNull()
    await inner(ch).restSend([])
    expect(flush).not.toHaveBeenCalled()
    ch.resume()
    expect(inner(ch).hbTimer).not.toBeNull()
    await inner(ch).restSend([])
    expect(flush).toHaveBeenCalledTimes(1)
  })

  it('recovers from offline to fallback on a heartbeat-only REST success (no pending messages)', async () => {
    const flush = vi.fn(async () => ({ acks: [], messages: [] as ServerMessage[] }))
    const { ch } = make(flush)
    open.push(ch)
    await ch.start()
    inner(ch).status = 'offline'
    inner(ch).restTimer = setInterval(() => undefined, 60_000) // the REST loop was running before the blip
    await ch.send({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: false })
    expect(flush).toHaveBeenCalledTimes(1)
    expect(ch.currentStatus).toBe('fallback')
    expect(ch.pendingCount).toBe(0)
  })

  it('delivers submitted (expired) on 410 SESSION_EXPIRED', async () => {
    const { ch, server } = make(async () => {
      throw new ApiError(410, 'SESSION_EXPIRED', 'Time is up')
    })
    open.push(ch)
    await seed(ch)
    await inner(ch).restSend([])
    expect(server).toEqual([{ t: 'submitted', reason: 'expired' }])
    expect(inner(ch).closed).toBe(true)
  })
})

vi.mock('idb-keyval', () => ({ get: async () => undefined, set: async () => undefined, del: async () => undefined }))
