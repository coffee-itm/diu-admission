import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError } from '../../lib/api'
import type { ExamChannel } from './channel'
import { onServer, setChannel, submitExam } from './engine'
import { useExam } from './store'

describe('onServer end-of-life messages (D-12)', () => {
  beforeEach(() => useExam.getState().reset())

  it('keeps submitted when a SESSION_TERMINATED error frame follows', () => {
    onServer({ t: 'submitted', reason: 'submitted' })
    onServer({ t: 'error', code: 'SESSION_TERMINATED', message: 'This exam session has ended' })
    expect(useExam.getState().ended).toEqual({ kind: 'submitted' })
  })

  it('keeps the staff terminate reason when an error frame follows', () => {
    onServer({ t: 'terminated', reason: 'Terminated by staff: cheating' })
    onServer({ t: 'error', code: 'SESSION_TERMINATED', message: 'This exam session has ended' })
    expect(useExam.getState().ended).toEqual({ kind: 'terminated', reason: 'Terminated by staff: cheating' })
  })
})

describe('submitExam retries (D-10)', () => {
  const session = {
    sessionId: 'sess-1',
    sessionKey: 'k',
    examId: 'e',
    deadlineAt: new Date().toISOString(),
    remaining: {},
    items: [],
  }
  beforeEach(() => {
    vi.useFakeTimers()
    useExam.getState().reset()
    useExam.getState().init(session as never)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('retries a 409 with the same Idempotency-Key and resolves once', async () => {
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'busy'))
      .mockResolvedValueOnce({ submitted: true, releaseAt: null })
    const p = submitExam()
    await vi.advanceTimersByTimeAsync(1000)
    await expect(p).resolves.toEqual({ submitted: true, releaseAt: null })
    expect(post).toHaveBeenCalledTimes(2)
    const keys = post.mock.calls.map((c) => (c[2] as { idempotencyKey: string }).idempotencyKey)
    expect(keys[0]).toBeTruthy()
    expect(keys[1]).toBe(keys[0])
    expect(useExam.getState().ended).toEqual({ kind: 'submitted' })
  })

  it.each([
    ['5xx', new ApiError(503, 'INTERNAL', 'down')],
    ['network error', new ApiError(0, 'NETWORK', 'Network error')],
    ['request timeout (D-26)', new ApiError(0, 'NETWORK', 'The request timed out', { timeout: true })],
  ])('retries a %s up to four times, then throws', async (_name, err) => {
    const post = vi.spyOn(api, 'post').mockRejectedValue(err)
    const p = submitExam()
    const settled = p.catch((e: unknown) => e)
    await vi.advanceTimersByTimeAsync(15_000)
    expect(await settled).toBeInstanceOf(ApiError)
    expect(post).toHaveBeenCalledTimes(5)
    expect(useExam.getState().ended).toBeNull()
  })

  it.each(['terminated', 'disqualified'])(
    'ends as terminated when the submit response status is %s (D-19)',
    async (status) => {
      vi.spyOn(api, 'post').mockResolvedValue({ submitted: true, status, releaseAt: null })
      await submitExam()
      expect(useExam.getState().ended).toEqual({ kind: 'terminated', reason: status })
    },
  )

  it('does not retry a 403', async () => {
    const post = vi.spyOn(api, 'post').mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no'))
    await expect(submitExam()).rejects.toMatchObject({ status: 403 })
    expect(post).toHaveBeenCalledTimes(1)
  })

  const stub = () => {
    const ch = { pause: vi.fn(), resume: vi.fn(), stop: vi.fn(), drain: async () => [], clear: async () => undefined }
    setChannel(ch as unknown as ExamChannel)
    return ch
  }
  afterEach(() => setChannel(null))

  it('concurrent submits share one request (D-23)', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({ submitted: true, releaseAt: null })
    const ch = stub()
    const a = submitExam()
    const b = submitExam()
    expect(await a).toEqual({ submitted: true, releaseAt: null })
    expect(await b).toEqual({ submitted: true, releaseAt: null })
    expect(post).toHaveBeenCalledTimes(1)
    expect(ch.pause).toHaveBeenCalledTimes(1)
    expect(ch.resume).not.toHaveBeenCalled()
  })

  it('concurrent submits retry as one sequence (D-23)', async () => {
    const post = vi
      .spyOn(api, 'post')
      .mockRejectedValueOnce(new ApiError(409, 'CONFLICT', 'busy'))
      .mockResolvedValueOnce({ submitted: true, releaseAt: null })
    const ch = stub()
    const a = submitExam()
    const b = submitExam()
    await vi.advanceTimersByTimeAsync(1000)
    expect(await a).toBe(await b)
    expect(post).toHaveBeenCalledTimes(2) // one request per attempt, not per caller
    expect(ch.pause).toHaveBeenCalledTimes(1)
  })

  it('a failing shared submit rejects both callers and resumes the channel once (D-23)', async () => {
    vi.spyOn(api, 'post').mockRejectedValue(new ApiError(403, 'FORBIDDEN', 'no'))
    const ch = stub()
    const a = submitExam()
    const b = submitExam()
    await expect(a).rejects.toMatchObject({ status: 403 })
    await expect(b).rejects.toMatchObject({ status: 403 })
    expect(ch.pause).toHaveBeenCalledTimes(1)
    expect(ch.resume).toHaveBeenCalledTimes(1)
  })
})
