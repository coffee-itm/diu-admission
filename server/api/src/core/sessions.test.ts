import { expect, it, vi } from 'vitest'
import type { Ctx } from './context'
import { processMessages, type HotMeta } from './sessions'

it('does not acknowledge or advance a batch when answer persistence fails', async () => {
  const qid = 'question'
  const redis = {
    exists: async () => 0,
    get: async () => JSON.stringify([{ qid, optionOrder: ['option'] }]),
    hset: vi.fn().mockReturnThis(),
    multi: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue([
      [null, 1],
      [null, 1],
    ]),
  }
  const db = {
    execute: vi
      .fn()
      .mockRejectedValueOnce(new Error('database unavailable'))
      .mockResolvedValue([{ qid, o: 'option', f: true, v: true, t: 2000, s: 2 }]),
  }
  const ctx = { redis, db } as unknown as Ctx
  const meta = { status: 'active', deadline: Date.now() + 60000, lastSeq: 0 } as HotMeta
  const save = () =>
    processMessages(
      ctx,
      'session',
      meta,
      [
        { t: 'answer', qid, opt: 'option', timeMs: 2000, seq: 1 },
        { t: 'flag', qid, on: true, seq: 2 },
      ],
      '127.0.0.1',
    )
  await expect(save()).rejects.toThrow('database unavailable')
  expect(meta.lastSeq).toBe(0)
  expect(redis.hset).not.toHaveBeenCalled()
  await expect(save()).resolves.toMatchObject({ acks: [1, 2] })
  expect(meta.lastSeq).toBe(2)
  expect(db.execute).toHaveBeenCalledTimes(2)
})

it('updates heartbeat and sequence together without fetching the paper or acknowledging a failed write', async () => {
  const redis = {
    exists: async () => 0,
    get: vi.fn(),
    multi: vi.fn().mockReturnThis(),
    hset: vi.fn().mockReturnThis(),
    zadd: vi.fn().mockReturnThis(),
    pexpire: vi.fn().mockReturnThis(),
    exec: vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValue([
        [null, 1],
        [null, 1],
        [null, 1],
      ]),
  }
  const ctx = { redis } as unknown as Ctx
  const meta = { status: 'active', deadline: Date.now() + 60000, lastSeq: 4, lastHb: 1 } as HotMeta
  const send = () =>
    processMessages(
      ctx,
      'session',
      meta,
      [{ t: 'hb', seq: 5, clientTs: 1, focused: true, fullscreen: true, visible: true }],
      '127.0.0.1',
    )
  await expect(send()).rejects.toThrow('Heartbeat cache update failed')
  expect(meta).toMatchObject({ lastSeq: 4, lastHb: 1 })
  await expect(send()).resolves.toMatchObject({ acks: [5] })
  expect(meta.lastSeq).toBe(5)
  expect(redis.hset).toHaveBeenCalledTimes(2)
  expect(redis.hset).toHaveBeenLastCalledWith('diu:sess:session', 'lastHb', String(meta.lastHb), 'lastSeq', '5')
  expect(redis.get).not.toHaveBeenCalled()
})
