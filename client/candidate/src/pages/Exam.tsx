import { useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router'
import { AlertTriangle, ChevronLeft, ChevronRight, Eraser, Flag, Grid3x3, Maximize, WifiOff } from 'lucide-react'
import { Alert, Button, cn, Dialog, DialogContent, SheetContent, Spinner } from '@diu/ui'
import { api } from '../lib/api'
import { clock } from '../lib/format'
import {
  answer,
  autoSubmit,
  examErrorMessage,
  fetchQuestion,
  goTo,
  markShown,
  startOrResume,
  submitExam,
  toggleFlag,
  useExamEngine,
} from '../features/exam/engine'
import { renderStem } from '../features/exam/markdown'
import { useExam, type Item } from '../features/exam/store'
import { Watermark } from '../features/integrity/Watermark'
import { getChannel } from '../features/exam/engine'
import { openCamera, startProctor, type ProctorHandle } from '../features/proctor/proctor'
import { isIOS } from '../features/integrity/detectors'

function useTimer() {
  const deadline = useExam((s) => s.deadline)
  const [left, setLeft] = useState(() => deadline - api.clock.now())
  useEffect(() => {
    const t = setInterval(() => setLeft(deadline - api.clock.now()), 250)
    return () => clearInterval(t)
  }, [deadline])
  return left
}

export function ExamPage() {
  const { examId = '' } = useParams()
  const navigate = useNavigate()
  const session = useExam((s) => s.session)
  const ended = useExam((s) => s.ended)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!session || session.examId !== examId) startOrResume(examId).catch((e) => setError(examErrorMessage(e)))
  }, [examId, session])
  useExamEngine(!!session && !ended)

  if (ended?.kind === 'submitted' || ended?.kind === 'expired')
    return <Navigate to={`/submitted?exam=${examId}${ended.kind === 'expired' ? '&expired=1' : ''}`} replace />
  if (error)
    return (
      <div className="mx-auto grid max-w-md gap-4 p-6 pt-20">
        <Alert tone="danger" title="Can't open the exam">
          {error}
        </Alert>
        <Button onClick={() => navigate('/dashboard')} id="exam-error-back">
          Back to dashboard
        </Button>
      </div>
    )
  if (!session)
    return (
      <div className="grid min-h-dvh place-items-center">
        <Spinner />
      </div>
    )
  return <ExamScreen />
}

function ExamScreen() {
  const s = useExam()
  const navigate = useNavigate()
  const session = s.session!
  const item = s.items[s.index]
  const q = s.questions[s.index]
  const left = useTimer()
  const [gridOpen, setGridOpen] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitFailed, setSubmitFailed] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [fsOut, setFsOut] = useState(() => document.fullscreenEnabled && !isIOS() && !document.fullscreenElement)
  const autoSubmitted = useRef(false)
  const section = session.sections.find((x) => s.index >= x.start && s.index < x.start + x.count)
  const camRef = useRef<HTMLVideoElement>(null)
  const [camError, setCamError] = useState(false)
  const [rendered, setRendered] = useState<Record<number, string>>({})

  // Webcam proctoring (when the exam requires it).
  useEffect(() => {
    if (!session.webcamRequired || !camRef.current) return
    let handle: ProctorHandle | null = null
    let stopped = false
    openCamera()
      .then(async (stream): Promise<ProctorHandle | null> => {
        if (stopped) {
          stream.getTracks().forEach((t) => t.stop())
          return null
        }
        return startProctor({
          stream,
          video: camRef.current!,
          sessionId: session.sessionId,
          report: (type, data = {}) => void getChannel()?.send({ t: 'event', type, clientTs: Date.now(), data }),
        })
      })
      .then((h) => (handle = h))
      .catch(() => {
        setCamError(true)
        void getChannel()?.send({
          t: 'event',
          type: 'proctor_no_face',
          clientTs: Date.now(),
          data: { cameraUnavailable: true },
        })
      })
    return () => {
      stopped = true
      handle?.stop()
    }
  }, [session.webcamRequired, session.sessionId])

  // render_mode = image: fetch the server-rendered PNG (bearer auth → blob URL). A busy server answers 503/429 with
  // Retry-After (D-25): retry those and network errors with backoff; other statuses (403, 404, …) are final.
  useEffect(() => {
    if (session.renderMode !== 'image' || rendered[s.index]) return
    const dark = document.documentElement.dataset.theme === 'dark'
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (attempt: number): void => {
      fetch(
        `${import.meta.env.VITE_API_BASE ?? '/v1'}/sessions/${session.sessionId}/questions/${s.index}/image${dark ? '?dark=true' : ''}`,
        {
          headers: { authorization: `Bearer ${api.accessToken}`, 'x-client': 'candidate' },
          signal: AbortSignal.timeout(20_000), // a stalled fetch (headers or body) is retried like a network error
        },
      )
        .then((r) => {
          if (r.ok) return r.blob()
          throw Object.assign(new Error('image'), { status: r.status })
        })
        .then((b) => !stopped && setRendered((m) => ({ ...m, [s.index]: URL.createObjectURL(b) })))
        .catch((e: { status?: number }) => {
          const retryable = e.status === undefined || e.status === 429 || e.status >= 500
          if (!stopped && retryable && attempt < 6) timer = setTimeout(() => load(attempt + 1), 1000 * 2 ** attempt)
        })
    }
    load(0)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [session.renderMode, session.sessionId, s.index, rendered])

  // Load current question, prefetch only the next (§11.2).
  useEffect(() => {
    let alive = true
    fetchQuestion(session.sessionId, s.index)
      .then((qq) => {
        if (!alive) return
        useExam.getState().setQuestion(qq)
        markShown(qq.qid)
        if (s.index + 1 < s.items.length)
          void fetchQuestion(session.sessionId, s.index + 1)
            .then((n) => useExam.getState().setQuestion(n))
            .catch(() => undefined)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [session.sessionId, s.index, s.items.length])

  // Timer milestones (aria-live) and auto-submit at 0 (the server also finalizes at deadline + grace).
  useEffect(() => {
    if (left <= 0 && !autoSubmitted.current && !s.ended) {
      autoSubmitted.current = true
      void autoSubmit(() => setFinishing(true))
    }
  }, [left, s.ended])

  // Fullscreen guard (not on iOS).
  useEffect(() => {
    if (!document.fullscreenEnabled || isIOS()) return
    const on = () => setFsOut(!document.fullscreenElement)
    document.addEventListener('fullscreenchange', on)
    return () => document.removeEventListener('fullscreenchange', on)
  }, [])

  // Keyboard answering: 1–4 / A–D, ←/→ to move.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || !q || confirm) return
      const k = e.key.toLowerCase()
      const idx = '1234'.indexOf(k) >= 0 ? '1234'.indexOf(k) : 'abcd'.indexOf(k)
      if (idx >= 0 && q.options[idx]) answer(q.qid, q.options[idx]!.id)
      if (e.key === 'ArrowRight') goTo(s.index + 1)
      if (e.key === 'ArrowLeft') goTo(s.index - 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [q, s.index, confirm])

  // aria-live milestones at 10 / 5 / 1 min (derived, so the text only changes at the milestone).
  const minLeft = Math.ceil(left / 60_000)
  const announce = [10, 5, 1].includes(minLeft) ? `${minLeft} minute${minLeft > 1 ? 's' : ''} remaining` : ''
  const answered = s.items.filter((i) => i.answered).length
  const flagged = s.items.filter((i) => i.flagged).length
  const warnTime = left < 5 * 60_000
  const doSubmit = async () => {
    setSubmitting(true)
    setSubmitFailed(false)
    try {
      await submitExam()
    } catch {
      setSubmitting(false)
      setSubmitFailed(true)
    }
  }

  if (s.ended?.kind === 'terminated' || s.ended?.kind === 'kicked')
    return (
      <div className="mx-auto grid max-w-md gap-4 p-6 pt-20" data-testid="exam-ended">
        <Alert
          tone="danger"
          title={s.ended.kind === 'kicked' ? 'Exam opened somewhere else' : 'Your exam has been ended'}
        >
          {s.ended.kind === 'kicked'
            ? 'This exam is now open on another tab or device. Only one can be active.'
            : (s.ended.reason ?? 'An integrity rule was broken.')}{' '}
          Your answers so far were saved. The exam office will review it.
        </Alert>
        <Button onClick={() => navigate('/dashboard')} id="ended-back">
          Back to dashboard
        </Button>
      </div>
    )

  return (
    <div className="flex min-h-dvh flex-col bg-background" data-testid="exam-screen">
      <div aria-live="assertive" className="sr-only">
        {announce}
      </div>
      <header className="sticky top-0 z-20 border-b border-border bg-surface">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-3 sm:px-4">
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs text-muted-foreground">{session.examTitle}</p>
            <p className="truncate text-sm font-medium">{section?.name}</p>
          </div>
          {s.status !== 'online' ? (
            <span
              className={cn(
                'flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium',
                s.status === 'fallback' ? 'bg-warning-soft text-warning' : 'bg-danger-soft text-danger',
              )}
              data-testid="conn-status"
            >
              <WifiOff className="size-3" />{' '}
              {s.status === 'fallback' ? 'Limited' : s.status === 'connecting' ? 'Connecting' : 'Offline'}
            </span>
          ) : null}
          <div
            className={cn(
              'rounded-md px-3 py-1.5 font-mono text-lg font-semibold tabular-nums',
              warnTime ? 'bg-danger-soft text-danger animate-pulse-soft' : 'bg-muted',
            )}
            role="timer"
            aria-label="Time remaining"
            data-testid="timer"
          >
            {clock(left)}
          </div>
          <Button
            variant="secondary"
            size="icon"
            className="lg:hidden"
            onClick={() => setGridOpen(true)}
            aria-label="Question grid"
            id="open-grid"
          >
            <Grid3x3 />
          </Button>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-3 pb-2 sm:px-4" aria-label="Sections">
          {session.sections.map((sec) => (
            <button
              key={sec.code}
              id={`section-${sec.code}`}
              className={cn(
                'whitespace-nowrap rounded-full px-3 py-1 text-xs font-medium',
                sec === section
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-muted text-muted-foreground hover:text-foreground',
              )}
              onClick={() => goTo(sec.start)}
            >
              {sec.name}
            </button>
          ))}
        </nav>
      </header>

      {finishing ? (
        <div className="p-3" data-testid="finishing-alert">
          <Alert tone="warning" title="Finishing your submission">
            Your answers are saved. Don't close this page.
          </Alert>
        </div>
      ) : null}

      {s.status === 'offline' ? (
        <div
          className="bg-danger-soft px-4 py-2 text-center text-sm text-danger"
          role="status"
          data-testid="offline-banner"
        >
          Connection lost. Keep answering — {s.pending} change{s.pending === 1 ? '' : 's'} saved on this device will
          sync when you reconnect. Long disconnections can end your exam.
        </div>
      ) : null}

      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-4 p-3 sm:p-4 lg:grid-cols-[1fr_18rem]">
        <main className="relative flex flex-col overflow-hidden rounded-lg border border-border bg-surface shadow-card">
          <Watermark text={session.watermark} sessionId={session.sessionId} />
          <div className="relative flex-1 p-5 sm:p-8">
            <p className="mb-4 text-sm text-muted-foreground" data-testid="q-position">
              Question {s.index + 1} of {s.items.length}
            </p>
            {q ? (
              <>
                {q.imageMode ? (
                  rendered[s.index] ? (
                    <img
                      src={rendered[s.index]}
                      alt={`Question ${s.index + 1} (image)`}
                      className="mb-6 w-full rounded-md border border-border"
                      data-testid="q-stem"
                      draggable={false}
                    />
                  ) : (
                    <div className="mb-6 h-48 animate-pulse-soft rounded-md bg-muted" data-testid="q-stem" />
                  )
                ) : (
                  <div className="mb-6 text-lg leading-relaxed" data-testid="q-stem">
                    {renderStem(q.stem)}
                  </div>
                )}
                {q.imageUrl ? (
                  <img
                    src={q.imageUrl}
                    alt="Question figure"
                    className="mb-6 max-h-80 rounded-md border border-border"
                    draggable={false}
                  />
                ) : null}
                <div role="radiogroup" aria-label="Answer options" className="grid gap-3">
                  {q.options.map((o, i) => {
                    const selected = item?.optionId === o.id
                    return (
                      <button
                        key={o.id}
                        role="radio"
                        aria-checked={selected}
                        id={`option-${i}`}
                        data-testid={`option-${i}`}
                        onClick={() => answer(q.qid, o.id)}
                        className={cn(
                          'flex min-h-14 items-center gap-4 rounded-md border px-4 py-3 text-left transition-colors',
                          selected ? 'border-primary bg-primary-soft' : 'border-border-strong hover:bg-muted',
                        )}
                      >
                        <span
                          className={cn(
                            'grid size-8 shrink-0 place-items-center rounded-full border text-sm font-semibold',
                            selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong',
                          )}
                        >
                          {o.label}
                        </span>
                        <span>{q.imageMode ? `Option ${o.label}` : o.text}</span>
                      </button>
                    )
                  })}
                </div>
              </>
            ) : (
              <div className="grid gap-3">
                <div className="h-6 w-3/4 animate-pulse-soft rounded bg-muted" />
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-14 animate-pulse-soft rounded-md bg-muted" />
                ))}
              </div>
            )}
          </div>
          <footer className="relative flex flex-wrap items-center gap-2 border-t border-border p-3 sm:p-4">
            <Button
              variant="secondary"
              onClick={() => goTo(s.index - 1)}
              disabled={s.index === 0}
              id="prev"
              data-testid="prev"
            >
              <ChevronLeft /> Prev
            </Button>
            <Button
              variant={item?.flagged ? 'soft' : 'ghost'}
              onClick={() => item && toggleFlag(item.qid)}
              aria-pressed={!!item?.flagged}
              id="flag"
              data-testid="flag"
            >
              <Flag /> {item?.flagged ? 'Flagged' : 'Flag'}
            </Button>
            <Button
              variant="ghost"
              onClick={() => item && answer(item.qid, null)}
              disabled={!item?.optionId}
              id="clear"
              data-testid="clear"
            >
              <Eraser /> Clear
            </Button>
            <div className="flex-1" />
            {s.index < s.items.length - 1 ? (
              <Button onClick={() => goTo(s.index + 1)} id="next" data-testid="next">
                Next <ChevronRight />
              </Button>
            ) : (
              <Button onClick={() => setConfirm(true)} id="finish" data-testid="finish">
                Finish
              </Button>
            )}
          </footer>
        </main>
        {session.webcamRequired ? (
          <video
            ref={camRef}
            muted
            playsInline
            className={cn(
              'fixed bottom-20 right-3 z-30 aspect-[4/3] w-28 rounded-md border border-border bg-muted object-cover shadow-pop lg:bottom-4',
              camError && 'hidden',
            )}
            aria-label="Your camera"
            data-testid="proctor-video"
          />
        ) : null}
        <aside className="hidden lg:block">
          <GridPanel items={s.items} current={s.index} onPick={goTo} />
          <Button
            className="mt-3 w-full"
            variant="secondary"
            onClick={() => setConfirm(true)}
            id="submit-open"
            data-testid="submit-open"
          >
            Submit exam
          </Button>
        </aside>
      </div>

      <Dialog open={gridOpen} onOpenChange={setGridOpen}>
        <SheetContent title="Questions">
          <GridPanel
            items={s.items}
            current={s.index}
            onPick={(i) => {
              goTo(i)
              setGridOpen(false)
            }}
          />
          <Button onClick={() => (setGridOpen(false), setConfirm(true))} id="submit-open-mobile">
            Submit exam
          </Button>
        </SheetContent>
      </Dialog>

      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent title="Submit your exam?" description="You can't change your answers after submitting.">
          <dl className="grid grid-cols-3 gap-2 text-center" data-testid="submit-summary">
            <div className="rounded-md bg-success-soft p-3">
              <dt className="text-xs text-muted-foreground">Answered</dt>
              <dd className="text-xl font-semibold text-success">{answered}</dd>
            </div>
            <div className="rounded-md bg-muted p-3">
              <dt className="text-xs text-muted-foreground">Unanswered</dt>
              <dd className="text-xl font-semibold">{s.items.length - answered}</dd>
            </div>
            <div className="rounded-md bg-warning-soft p-3">
              <dt className="text-xs text-muted-foreground">Flagged</dt>
              <dd className="text-xl font-semibold text-warning">{flagged}</dd>
            </div>
          </dl>
          {submitFailed ? (
            <div data-testid="submit-failed">
              <Alert tone="danger" title="Couldn't submit yet">
                Your answers are saved. Check your connection and try again.
              </Alert>
            </div>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(false)} id="submit-cancel">
              Keep working
            </Button>
            <Button onClick={doSubmit} loading={submitting} id="submit-confirm" data-testid="submit-confirm">
              Submit
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={!!s.warning} onOpenChange={(o) => !o && s.warn(null)}>
        <DialogContent
          title={
            s.warning?.level === 'info'
              ? 'Message from the exam office'
              : s.warning?.level === 'final'
                ? 'Final warning'
                : 'Warning'
          }
          hideClose
        >
          <div className="flex gap-3" data-testid="warning-modal">
            <AlertTriangle
              className={cn('size-6 shrink-0', s.warning?.level === 'final' ? 'text-danger' : 'text-warning')}
            />
            <p className="text-sm">{s.warning?.message}</p>
          </div>
          <Button onClick={() => s.warn(null)} id="warning-ack" data-testid="warning-ack">
            I understand
          </Button>
        </DialogContent>
      </Dialog>

      {fsOut && !s.warning ? (
        <div className="fixed inset-0 z-40 grid place-items-center bg-overlay p-6" data-testid="fullscreen-guard">
          <div className="grid max-w-sm gap-4 rounded-lg bg-surface-raised p-6 text-center shadow-pop">
            <Maximize className="mx-auto size-8 text-primary" />
            <p className="font-semibold">Return to fullscreen to continue</p>
            <p className="text-sm text-muted-foreground">
              Leaving fullscreen is recorded. Your timer is still running.
            </p>
            <Button
              onClick={() => void document.documentElement.requestFullscreen().catch(() => undefined)}
              id="reenter-fullscreen"
            >
              Return to fullscreen
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  )
}

function GridPanel({ items, current, onPick }: { items: Item[]; current: number; onPick: (i: number) => void }) {
  return (
    <div className="rounded-lg border border-border bg-surface p-4">
      <div className="grid grid-cols-5 gap-2" data-testid="question-grid">
        {items.map((it) => (
          <button
            key={it.qid}
            id={`grid-${it.index}`}
            onClick={() => onPick(it.index)}
            aria-current={it.index === current ? 'step' : undefined}
            aria-label={`Question ${it.index + 1}${it.answered ? ', answered' : it.visited ? ', skipped' : ', not visited'}${it.flagged ? ', flagged' : ''}`}
            className={cn(
              'relative grid h-10 place-items-center rounded-md border text-sm font-medium tabular-nums',
              it.answered
                ? 'border-primary bg-primary text-primary-foreground'
                : it.visited
                  ? 'border-warning bg-warning-soft text-warning'
                  : 'border-border-strong text-muted-foreground',
              it.index === current && 'ring-2 ring-ring ring-offset-2 ring-offset-surface',
            )}
          >
            {it.index + 1}
            {it.flagged ? <Flag className="absolute -right-1 -top-1 size-3 fill-warning text-warning" /> : null}
          </button>
        ))}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <span className="size-3 rounded-sm bg-primary" /> Answered
        </div>
        <div className="flex items-center gap-2">
          <span className="size-3 rounded-sm border border-warning bg-warning-soft" /> Skipped
        </div>
        <div className="flex items-center gap-2">
          <span className="size-3 rounded-sm border border-border-strong" /> Not visited
        </div>
        <div className="flex items-center gap-2">
          <Flag className="size-3 text-warning" /> Flagged
        </div>
      </dl>
    </div>
  )
}
