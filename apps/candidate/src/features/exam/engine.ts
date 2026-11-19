import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { DEADLINE_GRACE_MS } from '@diu/domain'
import type { CandidateQuestion, ServerMessage, SessionState, StartSessionResponse } from '@diu/schemas'
import { api, ApiError } from '../../lib/api'
import { deviceId } from '../../lib/device'
import { startDetectors } from '../integrity/detectors'
import { ExamChannel } from './channel'
import { useExam } from './store'

let channel: ExamChannel | null = null
const qCache = new Map<string, CandidateQuestion>()

export const getChannel = () => channel
/** Test seam: lets unit tests drive submitExam against a stub channel. */
export const setChannel = (c: ExamChannel | null) => (channel = c)

let webcamGrantedFlag = false
export const setWebcamGranted = (v: boolean) => (webcamGrantedFlag = v)

export async function startOrResume(examId: string, webcamGranted = webcamGrantedFlag) {
  const s = await api.post<StartSessionResponse>('/sessions', {
    examId,
    deviceId: deviceId(),
    declarationAccepted: true,
    webcamGranted,
  })
  useExam.getState().init(s)
  return s
}

export async function fetchQuestion(sessionId: string, index: number) {
  const key = `${sessionId}:${index}`
  const cached = qCache.get(key)
  if (cached) return cached
  const q = await api.get<CandidateQuestion>(`/sessions/${sessionId}/questions/${index}`)
  qCache.set(key, q)
  return q
}

/** Time spent per question (accumulates while the question is on screen and the page is visible). */
const timeSpent = new Map<string, number>()
let shownAt = 0
let shownQid: string | null = null
export function markShown(qid: string | null) {
  const now = performance.now()
  if (shownQid && shownAt) timeSpent.set(shownQid, (timeSpent.get(shownQid) ?? 0) + (now - shownAt))
  shownQid = qid
  shownAt = qid ? now : 0
}
export const timeOn = (qid: string) =>
  Math.round((timeSpent.get(qid) ?? 0) + (shownQid === qid && shownAt ? performance.now() - shownAt : 0))

export function answer(qid: string, opt: string | null) {
  useExam.getState().answer(qid, opt)
  void channel?.send({ t: 'answer', qid, opt, timeMs: timeOn(qid) })
}
export function toggleFlag(qid: string) {
  const it = useExam.getState().items.find((i) => i.qid === qid)
  const on = !it?.flagged
  useExam.getState().flag(qid, on)
  void channel?.send({ t: 'flag', qid, on })
}
export function goTo(index: number) {
  const st = useExam.getState()
  if (index < 0 || index >= st.items.length) return
  st.setIndex(index)
  void channel?.send({ t: 'nav', index })
}

// One Idempotency-Key per submit action; retries (auto-submit at 0, a second click after a network error) reuse it.
const submitKeys = new Map<string, string>()

const RETRY_MS = [1000, 2000, 4000, 8000] // ≈15 s, inside the server's 30 s deadline grace
const STUCK_RETRY_MS = 10_000
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
/** Worth retrying: busy/finalizing (409), timeouts, rate limits, server errors and network failures. */
const retryable = (e: unknown) =>
  e instanceof ApiError && (e.code === 'NETWORK' || [408, 409, 429].includes(e.status) || e.status >= 500)

async function doSubmit(): Promise<SubmitResult | null> {
  const s = useExam.getState().session
  if (!s) return null
  const idempotencyKey = submitKeys.get(s.sessionId) ?? crypto.randomUUID()
  submitKeys.set(s.sessionId, idempotencyKey)
  const ch = channel
  ch?.pause() // no heartbeat/REST 410 may race the submit: the server's "ended" is ambiguous until it settles
  for (let attempt = 0; ; attempt++) {
    // Re-drain on every attempt: the server ignores body changes for a key it has seen, but a first try may not have landed.
    const messages = (await channel?.drain()) ?? []
    try {
      const r = await api.post<SubmitResult>(`/sessions/${s.sessionId}/submit`, messages.length ? { messages } : {}, {
        idempotencyKey,
      })
      await channel?.clear()
      channel?.stop()
      channel = null
      // D-19: a pending policy decision wins over the submit; show the applied outcome, not "submitted".
      if (r.status === 'terminated' || r.status === 'disqualified') onServer({ t: 'terminated', reason: r.status })
      else useExam.getState().end({ kind: 'submitted' })
      return r
    } catch (e) {
      if (attempt >= RETRY_MS.length || !retryable(e)) {
        ch?.resume()
        throw e
      }
      await sleep(RETRY_MS[attempt]!)
    }
  }
}

type SubmitResult = { submitted: boolean; status?: string; releaseAt: string | null }
// Single flight: the manual button and the time-up auto-submit share one POST sequence, one key and one pause/resume.
let inflight: Promise<SubmitResult | null> | null = null
export function submitExam(): Promise<SubmitResult | null> {
  return (inflight ??= doSubmit().finally(() => (inflight = null)))
}

/**
 * Auto-submit at timer 0: never swallow a failure. `onStuck` fires when the retries are exhausted (show "finishing
 * your submission"); we keep trying until deadline + grace, after which the server sweep has finalized it. Passes
 * are ~25 s apart (≈15 s of inner backoff + a 10 s sleep).
 */
export async function autoSubmit(onStuck: () => void) {
  for (;;) {
    try {
      await submitExam()
      return
    } catch (e) {
      const st = useExam.getState()
      if (st.ended) return
      if (e instanceof ApiError && e.status === 410) return onServer({ t: 'error', code: e.code, message: e.message })
      onStuck()
      if (api.clock.now() > st.deadline + DEADLINE_GRACE_MS) return st.end({ kind: 'expired' })
      await sleep(STUCK_RETRY_MS)
    }
  }
}

/** Server -> client messages. The first outcome (submitted/terminated/expired/kicked) wins; later ones are ignored by the store. */
export function onServer(m: ServerMessage) {
  const st = useExam.getState()
  switch (m.t) {
    case 'welcome':
    case 'time':
      api.clock.record(m.serverTime, Date.now(), Date.now())
      st.setDeadline(Date.parse(m.deadline))
      if (m.t === 'welcome') st.setRemaining(m.remaining)
      break
    case 'warn':
      st.warn({ message: m.message, level: m.level })
      if (m.remaining) st.setRemaining(m.remaining)
      void channel?.send({ t: 'event', type: 'warning_shown', clientTs: Date.now(), data: { level: m.level } })
      break
    case 'policy':
      st.setRemaining(m.remaining)
      break
    case 'terminated':
      st.end({ kind: 'terminated', reason: m.reason })
      void channel?.clear()
      break
    case 'submitted':
      st.end({ kind: m.reason === 'expired' ? 'expired' : 'submitted' })
      void channel?.clear()
      break
    case 'kicked':
      st.end({ kind: 'kicked' })
      break
    case 'nack':
      if (m.code === 'SESSION_EXPIRED') st.end({ kind: 'expired' })
      if (m.code === 'SESSION_TERMINATED') st.end({ kind: 'terminated' })
      break
    case 'error':
      if (['SESSION_TERMINATED', 'RECONNECT_WINDOW_EXCEEDED'].includes(m.code))
        st.end({ kind: 'terminated', reason: m.message })
      if (m.code === 'SESSION_EXPIRED') st.end({ kind: 'expired' })
      break
  }
}

/** Wires the channel, detectors and server messages for the active session. */
export function useExamEngine(active: boolean) {
  const session = useExam((s) => s.session)
  const navigate = useNavigate()
  const started = useRef<string | null>(null)

  useEffect(() => {
    if (!active || !session || started.current === session.sessionId) return
    started.current = session.sessionId
    channel = new ExamChannel({
      sessionId: session.sessionId,
      sessionKey: session.sessionKey,
      deviceId: deviceId(),
      serverLastSeq: session.lastSeq,
      getToken: () => api.accessToken,
      onServer,
      onStatus: (s, p) => useExam.getState().setStatus(s, p),
      restFlush: (messages) => api.patch(`/sessions/${session.sessionId}/state`, { messages }),
      fetchStatus: () =>
        api.get<SessionState>(`/sessions/current?exam=${encodeURIComponent(session.examId)}`).then((r) => r.status),
    })
    void channel.start()
    const stopDetectors = startDetectors({
      appRoot: document.getElementById('root'),
      devtoolsTraps: !import.meta.env.DEV,
      report: (type, data = {}) => void channel?.send({ t: 'event', type, clientTs: Date.now(), data }),
    })
    // Refresh the access token before it expires (WS hello needs a valid one on reconnect).
    const refresher = setInterval(() => void api.refresh(), 10 * 60_000)
    return () => {
      stopDetectors()
      clearInterval(refresher)
      markShown(null)
    }
  }, [active, session])

  useEffect(() => {
    return () => {
      channel?.stop()
      channel = null
      started.current = null
    }
  }, [])

  return { navigate }
}

export function examErrorMessage(e: unknown) {
  if (!(e instanceof ApiError)) return 'Something went wrong. Please try again.'
  const map: Record<string, string> = {
    EMAIL_NOT_VERIFIED: 'Verify your email address before starting.',
    EXAM_NOT_OPEN: 'Your exam slot is not open right now.',
    ALREADY_ATTEMPTED: 'You have already taken this exam.',
    SEB_REQUIRED: 'This exam must be taken in Safe Exam Browser on a lab computer.',
    SESSION_EXPIRED: 'Time is up — your answers were submitted.',
    RECONNECT_WINDOW_EXCEEDED: 'You were offline longer than the allowed reconnect window. Contact the exam office.',
    FORBIDDEN: e.message,
  }
  return map[e.code] ?? e.message
}
