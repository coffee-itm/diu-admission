import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { AppError } from './errors'
import { renderWorkerDefault } from './cpus'
import type { renderQuestionPng } from './renderQuestion'

// Question images (R-047) are rendered in a small worker_threads pool so Satori's layout never blocks the API's event
// loop (D-25). FIFO queue, one job per worker. A crashed or hung (per-job timeout) worker is terminated, its job is
// rejected and the worker is replaced on demand. A full queue sheds load with a retryable 503.
type Q = Parameters<typeof renderQuestionPng>[0]
interface Job {
  q: Q
  resolve(png: Buffer): void
  reject(err: Error): void
}
interface Slot {
  w: Worker
  job?: Job
  timer?: NodeJS.Timeout
  fail(err: Error): void
}
export interface PoolOptions {
  /** Jobs allowed to wait for a free worker (default 200). */
  queueMax?: number
  /** Max time one render may take before its worker is killed (default 10 s). */
  timeoutMs?: number
  /** Worker factory (tests inject fakes). */
  spawn?: () => Worker
}

export const defaultRenderWorkers = renderWorkerDefault

// Bundled build: esbuild emits dist/render-worker.js next to dist/server.js. Source / test runs (.ts) load the worker
// through tsx's ESM loader, registered by a tiny eval bootstrap: `execArgv: ['--import', 'tsx']` is ignored by Node's
// worker threads, and Vitest's own transform doesn't reach them.
const isSource = import.meta.url.endsWith('.ts')
const spawnRenderWorker = () =>
  isSource
    ? new Worker(
        `require(${JSON.stringify(createRequire(import.meta.url).resolve('tsx/esm/api'))}).register(); import(${JSON.stringify(new URL('./renderWorker.ts', import.meta.url).href)})`,
        { eval: true },
      )
    : new Worker(new URL('./render-worker.js', import.meta.url))

export class RenderPool {
  private slots: Slot[] = []
  private queue: Job[] = []
  private closed = false
  private queueMax: number
  private timeoutMs: number
  private spawn: () => Worker
  constructor(
    private size: number,
    o: PoolOptions = {},
  ) {
    this.queueMax = o.queueMax ?? 200
    this.timeoutMs = o.timeoutMs ?? 10_000
    this.spawn = o.spawn ?? spawnRenderWorker
  }

  render(q: Q) {
    return new Promise<Buffer>((resolve, reject) => {
      if (this.closed) return reject(new Error('render pool closed'))
      // The queue only holds jobs while every worker is busy (pump drains it otherwise).
      if (this.queue.length >= this.queueMax)
        return reject(new AppError('RATE_LIMITED', 'Server is busy, retry shortly', undefined, 503))
      this.queue.push({ q, resolve, reject })
      this.pump()
    })
  }

  private pump() {
    while (this.queue.length) {
      const slot = this.slots.find((s) => !s.job) ?? (this.slots.length < this.size ? this.add() : undefined)
      if (!slot) return
      const job = this.queue.shift()!
      slot.job = job
      slot.timer = setTimeout(() => slot.fail(new Error(`render timed out after ${this.timeoutMs} ms`)), this.timeoutMs)
      slot.timer.unref()
      slot.w.postMessage({ id: 0, q: job.q })
    }
  }

  private add() {
    const w = this.spawn()
    w.unref()
    const slot: Slot = {
      w,
      fail: (err) => {
        clearTimeout(slot.timer)
        const job = slot.job
        slot.job = undefined
        this.slots = this.slots.filter((s) => s !== slot)
        void w.terminate()
        job?.reject(err)
        if (!this.closed) this.pump() // replaces the worker if work is waiting
      },
    }
    w.on('message', (m: { png?: ArrayBuffer; error?: string }) => {
      clearTimeout(slot.timer)
      const job = slot.job
      slot.job = undefined
      if (m.png) job?.resolve(Buffer.from(m.png))
      else job?.reject(new Error(m.error ?? 'render failed'))
      this.pump()
    })
    w.on('error', slot.fail)
    w.on('exit', (code) => slot.fail(new Error(`render worker exited (${code})`)))
    this.slots.push(slot)
    return slot
  }

  async close() {
    this.closed = true
    for (const j of this.queue.splice(0)) j.reject(new Error('render pool closed'))
    const slots = this.slots.splice(0)
    for (const s of slots) clearTimeout(s.timer)
    await Promise.allSettled(slots.map((s) => s.w.terminate()))
    for (const s of slots) s.job?.reject(new Error('render pool closed'))
  }
}

let pool: RenderPool | undefined

/** Renders a question PNG off the event loop. `workers = 0` renders inline (tests, tiny deployments). */
export async function renderInPool(q: Q, workers = defaultRenderWorkers(), queueMax = 200): Promise<Buffer> {
  if (workers <= 0) return (await import('./renderQuestion')).renderQuestionPng(q)
  pool ??= new RenderPool(workers, { queueMax })
  return pool.render(q)
}

/** Terminates the workers (app `onClose`); the next render starts a fresh pool. */
export async function closeRenderPool() {
  const p = pool
  pool = undefined
  await p?.close()
}
