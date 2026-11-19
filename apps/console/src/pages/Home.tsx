import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, ClipboardCheck, FileQuestion, Activity, Trophy } from 'lucide-react'
import type { StaffQuestion } from '@diu/schemas'
import { Button, Card, CardBody, CardHeader, PageHeader, Stat } from '@diu/ui'
import { api } from '../lib/api'
import { useAuth, useCan } from '../lib/auth'
import { fmtDateTime, ROLE_LABEL } from '../lib/format'
import { StatusBadge, useExams } from '../app/common'
import { Recommendations } from './ai'

export function Home() {
  const user = useAuth((s) => s.user)
  const can = useCan()
  const exams = useExams()
  const mine = useQuery({
    queryKey: ['questions', 'mine-summary'],
    queryFn: () => api.getEnvelope<StaffQuestion[]>('/questions?mine=true&limit=5'),
    enabled: can('question.write'),
  })
  const queue = useQuery({
    queryKey: ['review-queue'],
    queryFn: () => api.get<StaffQuestion[]>('/review-queue'),
    enabled: can('question.review_dept') || can('question.approve_final'),
  })
  const health = useQuery({
    queryKey: ['bank-health'],
    queryFn: () =>
      api.get<Array<{ section: string; difficulty: string; status: string; n: number }>>('/questions/bank-health'),
    enabled: can('question.view'),
  })
  const approved = (health.data ?? []).filter((r) => r.status === 'approved').reduce((a, r) => a + r.n, 0)
  const active = (exams.data ?? []).filter((e) => ['scheduled', 'live'].includes(e.status))
  return (
    <div>
      <PageHeader
        title={`Hello, ${user?.name.split(' ')[0] ?? ''}`}
        description={`${ROLE_LABEL[user?.role ?? '']} · DIU Admission console`}
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {can('question.view') ? <Stat label="Approved questions (in scope)" value={approved} /> : null}
        {queue.data ? (
          <Stat
            label="Awaiting your review"
            value={queue.data.length}
            tone={queue.data.length ? 'warning' : undefined}
          />
        ) : null}
        {can('question.write') ? (
          <Stat label="My questions" value={(mine.data?.meta?.total as number | undefined) ?? '—'} />
        ) : null}
        {can('exam.view') ? <Stat label="Active exams" value={active.length} /> : null}
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {can('question.view') ? <Recommendations /> : null}
        {queue.data && queue.data.length ? (
          <Card>
            <CardHeader
              title="Review queue"
              description="Questions waiting for your decision"
              action={
                <Button asChild size="sm" variant="secondary">
                  <Link to="/reviews">
                    <ClipboardCheck /> Open
                  </Link>
                </Button>
              }
            />
            <CardBody className="grid gap-2">
              {queue.data.slice(0, 5).map((q) => (
                <Link
                  key={q.id}
                  to={`/questions/${q.id}`}
                  className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <span className="truncate">{q.stem}</span>
                  <StatusBadge value={q.status} />
                </Link>
              ))}
            </CardBody>
          </Card>
        ) : null}
        {can('question.write') ? (
          <Card>
            <CardHeader
              title="Your recent questions"
              action={
                <Button asChild size="sm">
                  <Link to="/questions/new" id="home-new-question">
                    <FileQuestion /> New question
                  </Link>
                </Button>
              }
            />
            <CardBody className="grid gap-2">
              {(mine.data?.data ?? []).length === 0 ? (
                <p className="text-sm text-muted-foreground">No questions yet.</p>
              ) : null}
              {(mine.data?.data ?? []).map((q) => (
                <Link
                  key={q.id}
                  to={`/questions/${q.id}`}
                  className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <span className="truncate">{q.stem}</span>
                  <StatusBadge value={q.status} />
                </Link>
              ))}
            </CardBody>
          </Card>
        ) : null}
        {can('exam.view') && active.length ? (
          <Card>
            <CardHeader title="Exams" />
            <CardBody className="grid gap-2">
              {active.map((e) => (
                <div
                  key={e.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm"
                >
                  <div>
                    <p className="font-medium">{e.title}</p>
                    <p className="text-xs text-muted-foreground">
                      {e.slots[0] ? fmtDateTime(e.slots[0].startAt) : 'No slots'} · release {fmtDateTime(e.releaseAt)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge value={e.status} />
                    {can('live.view') ? (
                      <Button asChild size="sm" variant="secondary">
                        <Link to={`/live?exam=${e.id}`}>
                          <Activity /> Live
                        </Link>
                      </Button>
                    ) : null}
                    {can('results.view') ? (
                      <Button asChild size="sm" variant="ghost">
                        <Link to={`/results?exam=${e.id}`}>
                          <Trophy />
                        </Link>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ))}
              <Link to="/exams" className="mt-1 flex items-center gap-1 text-sm text-primary">
                All exams <ArrowRight className="size-4" />
              </Link>
            </CardBody>
          </Card>
        ) : null}
      </div>
    </div>
  )
}
