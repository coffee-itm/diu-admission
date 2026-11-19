import { useEffect, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Maximize, Wifi, XCircle, MonitorSmartphone } from 'lucide-react'
import type { CandidateExam } from '@diu/schemas'
import { Alert, Button, Card, Checkbox, Stepper } from '@diu/ui'
import { api } from '../lib/api'
import { JOURNEY_STEPS } from '../lib/nextAction'
import { examErrorMessage, setWebcamGranted, startOrResume } from '../features/exam/engine'
import { openCamera } from '../features/proctor/proctor'
import { isIOS } from '../features/integrity/detectors'

const RULES = [
  'Stay on this tab in fullscreen until you submit. Leaving the tab, switching apps or exiting fullscreen is recorded.',
  'Copy, paste, right-click, screenshots and developer tools are blocked and recorded.',
  'Use one device only. Opening the exam elsewhere is a violation.',
  'If your connection drops, your answers are kept on this device. Reconnect quickly — long disconnections can end your exam.',
  'The timer keeps running even if you are offline. The exam submits itself when time is up.',
  'Warnings tell you how many more times a rule can be broken before your exam is ended.',
]

export function Precheck() {
  const { examId = '' } = useParams()
  const navigate = useNavigate()
  const [agree, setAgree] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const exams = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<{ exams: CandidateExam[] }>('/candidate/dashboard'),
  })
  const exam = exams.data?.exams.find((e) => e.id === examId)
  const [camOk, setCamOk] = useState(false)
  const [camError, setCamError] = useState<string | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), [])
  const testCamera = async () => {
    setCamError(null)
    try {
      const s = await openCamera()
      streamRef.current = s
      if (videoRef.current) {
        videoRef.current.srcObject = s
        await videoRef.current.play().catch(() => undefined)
      }
      setCamOk(true)
      setWebcamGranted(true)
    } catch {
      setCamError('Camera access was denied or no camera was found. This exam cannot start without a camera.')
      setWebcamGranted(false)
    }
  }
  const checks = [
    { id: 'net', icon: Wifi, label: 'Internet connection', ok: navigator.onLine },
    {
      id: 'fs',
      icon: Maximize,
      label: isIOS() ? 'Fullscreen (not available on iPhone/iPad — the tab must stay open)' : 'Fullscreen supported',
      ok: document.fullscreenEnabled || isIOS(),
    },
    { id: 'screen', icon: MonitorSmartphone, label: 'Screen at least 320 px wide', ok: window.innerWidth >= 320 },
  ]
  const start = async () => {
    setBusy(true)
    setError(null)
    try {
      if (document.fullscreenEnabled && !document.fullscreenElement)
        await document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined)
      streamRef.current?.getTracks().forEach((t) => t.stop())
      await startOrResume(examId, !!exam?.webcamRequired && camOk)
      navigate(`/exam/${examId}`, { replace: true })
    } catch (e) {
      if (document.fullscreenElement) await document.exitFullscreen().catch(() => undefined)
      setError(examErrorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <Stepper steps={JOURNEY_STEPS} current={1} label="Your progress" />
      <div>
        <p className="text-sm text-muted-foreground">Before you start</p>
        <h1 className="font-display text-2xl font-bold tracking-tight">{exam?.title ?? 'Exam'}</h1>
        {exam ? (
          <p className="text-sm text-muted-foreground">
            {exam.totalQuestions} questions · {exam.durationMin} minutes · one attempt
          </p>
        ) : null}
      </div>
      <Card className="p-5">
        <h2 className="mb-3 font-display font-semibold">System check</h2>
        <ul className="grid gap-2">
          {checks.map((c) => (
            <li key={c.id} className="flex items-center gap-3 text-sm" data-testid={`check-${c.id}`}>
              {c.ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-danger" />}
              <c.icon className="size-4 text-muted-foreground" />
              {c.label}
            </li>
          ))}
        </ul>
        {exam?.securityProfile === 'LAB' ? (
          <Alert className="mt-4" tone="info">
            This is a lab exam. It only opens inside Safe Exam Browser on a campus computer.
          </Alert>
        ) : null}
        {exam?.webcamRequired ? (
          <div className="mt-4 grid gap-3 rounded-md border border-border p-4" data-testid="camera-check">
            <p className="text-sm">
              <strong>Camera required.</strong> Your camera is analysed on this device only; small snapshots (320×240)
              are saved every minute and when something looks wrong, and are deleted 90 days after results are
              published.
            </p>
            <video
              ref={videoRef}
              className="aspect-[4/3] w-48 rounded-md bg-muted object-cover"
              muted
              playsInline
              aria-label="Camera preview"
            />
            {camError ? <Alert tone="danger">{camError}</Alert> : null}
            <Button
              variant="secondary"
              onClick={testCamera}
              id="camera-test"
              data-testid="camera-test"
              className="justify-self-start"
            >
              {camOk ? 'Camera working ✓' : 'Allow camera'}
            </Button>
          </div>
        ) : null}
      </Card>
      <Card className="p-5">
        <h2 className="mb-3 font-display font-semibold">Rules</h2>
        <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted-foreground">
          {RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ol>
        <label
          className="mt-5 flex items-start gap-3 rounded-md border border-border bg-surface-sunken p-4 text-sm"
          htmlFor="declaration"
        >
          <Checkbox
            id="declaration"
            data-testid="declaration"
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
            className="mt-0.5"
          />
          <span>
            <strong>Integrity declaration.</strong> I will take this exam alone, without notes, other people, other
            devices or AI tools. I understand violations are recorded and can lead to disqualification.
          </span>
        </label>
      </Card>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={() => navigate('/dashboard')} id="precheck-back">
          Back
        </Button>
        <Button
          size="lg"
          disabled={!agree || !checks.every((c) => c.ok) || (!!exam?.webcamRequired && !camOk)}
          loading={busy}
          onClick={start}
          id="begin-exam"
          data-testid="begin-exam"
        >
          Begin exam
        </Button>
      </div>
    </div>
  )
}
