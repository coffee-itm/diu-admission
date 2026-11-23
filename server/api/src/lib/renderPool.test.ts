import { Worker } from 'node:worker_threads'
import { afterEach, describe, expect, it } from 'vitest'
import { AppError } from './errors'
import { RenderPool } from './renderPool'

// Fake workers (plain JS, no tsx): the pool's queue, timeout and crash handling don't depend on the real renderer.
const fake = (body: string) => () =>
  new Worker(`const { parentPort } = require('node:worker_threads'); ${body}`, { eval: true })
const ok = fake(
  `parentPort.on('message', ({ id }) => { const b = new Uint8Array([1, 2, 3]).buffer; parentPort.postMessage({ id, png: b }, [b]) })`,
)
const hang = fake(`parentPort.on('message', () => {})`)
// First worker hangs, replacements answer: proves a respawn after a timeout/crash serves the next job.
const flaky = (bad: string) => {
  let n = 0
  return () => (n++ === 0 ? fake(bad)() : ok())
}
const q = { stem: 's', options: [], watermark: 'w' }
let pool: RenderPool | undefined
afterEach(async () => {
  await pool?.close()
  pool = undefined
})

describe('RenderPool', () => {
  it('renders and returns the transferred bytes', async () => {
    pool = new RenderPool(1, { spawn: ok })
    expect([...(await pool.render(q))]).toEqual([1, 2, 3])
  })

  it('sheds load with a retryable 503 RATE_LIMITED once the queue is full', async () => {
    pool = new RenderPool(1, { queueMax: 2, timeoutMs: 5000, spawn: hang })
    const jobs = [pool.render(q), pool.render(q), pool.render(q)] // 1 running + 2 queued
    jobs.forEach((j) => j.catch(() => undefined))
    const err = await pool.render(q).catch((e) => e)
    expect(err).toBeInstanceOf(AppError)
    expect(err).toMatchObject({ code: 'RATE_LIMITED', status: 503 })
  })

  it('kills a hung worker after the timeout, rejects its job and serves the next one on a fresh worker', async () => {
    // The timeout also covers the replacement worker's start-up, so leave headroom for a loaded CI runner.
    pool = new RenderPool(1, { timeoutMs: 1000, spawn: flaky(`parentPort.on('message', () => {})`) })
    const first = pool.render(q)
    const second = pool.render(q) // queued behind the hung job
    await expect(first).rejects.toThrow(/timed out/)
    expect([...(await second)]).toEqual([1, 2, 3])
  })

  it('rejects the job of a crashed worker and respawns', async () => {
    pool = new RenderPool(1, { spawn: flaky(`parentPort.on('message', () => { throw new Error('boom') })`) })
    await expect(pool.render(q)).rejects.toThrow(/boom|exited/)
    expect([...(await pool.render(q))]).toEqual([1, 2, 3])
  })

  it('rejects everything on close', async () => {
    pool = new RenderPool(1, { spawn: hang })
    const a = pool.render(q)
    const b = pool.render(q)
    const settled = Promise.allSettled([a, b])
    await pool.close()
    expect((await settled).every((r) => r.status === 'rejected')).toBe(true)
    await expect(pool.render(q)).rejects.toThrow(/closed/)
  })
})
