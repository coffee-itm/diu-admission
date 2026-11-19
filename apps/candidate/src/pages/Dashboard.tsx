import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarClock, CheckCircle2, ClipboardList, MapPin, PlayCircle, Trophy } from 'lucide-react'
import type { CandidateExam } from '@diu/schemas'
import { Alert, Badge, Button, Card, EmptyState, Select, Skeleton, toast } from '@diu/ui'
import { api, ApiError } from '../lib/api'
import { clock, fmtDateTime, fmtTime } from '../lib/format'
import { useAuth } from '../features/auth/store'

function useNow(ms = 1000) {
  const [now, setNow] = useState(() => api.clock.now())
  useEffect(() => {
    const t = setInterval(() => setNow(api.clock.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

export function Dashboard() {
  const user = useAuth((s) => s.user)
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<{ exams: CandidateExam[]; emailVerified: boolean }>('/candidate/dashboard'),
    refetchInterval: 30_000,
  })
  return (
    <div className="grid gap-6">
      <div>
        <p className="text-sm text-muted-foreground">Welcome</p>
        <h1 className="text-2xl font-semibold tracking-tight" data-testid="dash-name">
          {user?.profile?.fullName ?? user?.name}
        </h1>
        {user?.profile ? <p className="text-sm text-muted-foreground">{user.profile.programName}</p> : null}
      </div>
      {q.data && !q.data.emailVerified ? (
        <Alert
          tone="warning"
          title="Verify your email to register for the exam"
          action={
            <Button asChild size="sm" variant="secondary">
              <Link to="/verify" id="dash-verify">
                Verify now
              </Link>
            </Button>
          }
        >
          We sent a code to {user?.email}.
        </Alert>
      ) : null}
      {q.isLoading ? (
        <Skeleton className="h-48" />
      ) : q.error ? (
        <Alert
          tone="danger"
          title="Couldn't load your dashboard"
          action={
            <Button size="sm" variant="secondary" onClick={() => q.refetch()}>
              Retry
            </Button>
          }
        />
      ) : q.data!.exams.length === 0 ? (
        <EmptyState icon={<ClipboardList />} title="No exam open for registration">
          When registration opens you'll be able to pick a slot here.
        </EmptyState>
      ) : (
        q.data!.exams.map((e) => <ExamCard key={e.id} exam={e} verified={q.data!.emailVerified} />)
      )}
    </div>
  )
}

function ExamCard({ exam, verified }: { exam: CandidateExam; verified: boolean }) {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const now = useNow()
  const [slotId, setSlotId] = useState(exam.registration?.slotId ?? '')
  const reg = useMutation({
    mutationFn: () => api.post(`/candidate/exams/${exam.id}/register`, { slotId }),
    onSuccess: () => {
      toast.success('Registered')
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
    },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : 'Registration failed'),
  })
  const slot = exam.slots.find((s) => s.id === exam.registration?.slotId)
  const regOpen = now >= Date.parse(exam.regStartAt) && now < Date.parse(exam.regEndAt)
  const slotOpen = slot && now >= Date.parse(slot.startAt) && now < Date.parse(slot.endAt)
  const done = exam.session && exam.session.status !== 'active'
  const canChangeSlot = !exam.session && regOpen && (!slot || Date.parse(slot.startAt) > now)

  return (
    <Card className="overflow-hidden" data-testid={`exam-${exam.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border p-5">
        <div className="grid gap-1">
          <h2 className="text-lg font-semibold">{exam.title}</h2>
          <p className="text-sm text-muted-foreground">
            {exam.totalQuestions} questions · {exam.durationMin} minutes ·{' '}
            {exam.securityProfile === 'LAB' ? 'Campus lab (Safe Exam Browser)' : 'Online'}
          </p>
        </div>
        {done ? (
          <Badge tone="success">
            <CheckCircle2 className="size-3" /> Submitted
          </Badge>
        ) : exam.registration ? (
          <Badge tone="primary">Registered</Badge>
        ) : regOpen ? (
          <Badge>Registration open</Badge>
        ) : (
          <Badge>Registration closed</Badge>
        )}
      </div>
      <div className="grid gap-4 p-5">
        {exam.resultAvailable ? (
          <Alert
            tone="success"
            title="Your result is published"
            action={
              <Button asChild size="sm">
                <Link to={`/result?exam=${exam.id}`} id="view-result" data-testid="view-result">
                  <Trophy /> View result
                </Link>
              </Button>
            }
          />
        ) : done ? (
          <Alert tone="info" title="Exam submitted">
            Results will be published on <strong>{fmtDateTime(exam.releaseAt)}</strong>.
          </Alert>
        ) : null}

        {!done && canChangeSlot ? (
          <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="grid gap-1.5 text-sm font-medium" htmlFor={`slot-${exam.id}`}>
              {exam.registration ? 'Your slot' : 'Choose a slot'}
              <Select
                id={`slot-${exam.id}`}
                data-testid="slot-select"
                value={slotId}
                onChange={(e) => setSlotId(e.target.value)}
                disabled={!verified}
              >
                <option value="">Select…</option>
                {exam.slots.map((s) => (
                  <option key={s.id} value={s.id} disabled={s.full && s.id !== exam.registration?.slotId}>
                    {fmtDateTime(s.startAt)} – {fmtTime(s.endAt)}
                    {s.location ? ` · ${s.location}` : ''}
                    {s.full ? ' (full)' : ''}
                  </option>
                ))}
              </Select>
            </label>
            <Button
              onClick={() => reg.mutate()}
              loading={reg.isPending}
              disabled={!verified || !slotId || slotId === exam.registration?.slotId}
              id="register-slot"
              data-testid="register-slot"
            >
              {exam.registration ? 'Change slot' : 'Register'}
            </Button>
          </div>
        ) : null}

        {slot && !done ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md bg-surface-sunken p-4">
            <div className="grid gap-1 text-sm">
              <span className="flex items-center gap-2 font-medium">
                <CalendarClock className="size-4 text-primary" /> {fmtDateTime(slot.startAt)} – {fmtTime(slot.endAt)}
              </span>
              {slot.location ? (
                <span className="flex items-center gap-2 text-muted-foreground">
                  <MapPin className="size-4" /> {slot.location}
                </span>
              ) : null}
              {!slotOpen && Date.parse(slot.startAt) > now ? (
                <span className="text-muted-foreground" aria-live="off">
                  Starts in <span className="font-mono tabular-nums">{clock(Date.parse(slot.startAt) - now)}</span>
                </span>
              ) : null}
            </div>
            <Button
              size="lg"
              disabled={!slotOpen}
              onClick={() => navigate(`/exam/${exam.id}/precheck`)}
              id="start-exam"
              data-testid="start-exam"
            >
              <PlayCircle /> {exam.session?.status === 'active' ? 'Resume exam' : 'Start exam'}
            </Button>
          </div>
        ) : null}
      </div>
    </Card>
  )
}
