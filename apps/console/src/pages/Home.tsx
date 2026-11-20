import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, CheckCircle2, FileQuestion, Activity, Trophy } from 'lucide-react'
import type { StaffQuestion } from '@diu/schemas'
import { Alert, Button, Card, CardBody, CardHeader, PageHeader, Skeleton, Stat } from '@diu/ui'
import { api } from '../lib/api'
import { useAuth, useCan } from '../lib/auth'
import { fmtDateTime, ROLE_LABEL } from '../lib/format'
import { StatusBadge, useExams } from '../app/common'
import { Recommendations } from './ai'
import { attentionItems } from './attention'

const statLink = 'block rounded-lg transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring'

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
  const reviewer = can('question.review_dept') || can('question.approve_final')
  const attentionLoading = (can('exam.view') && exams.isLoading) || (reviewer && queue.isLoading)
  const attentionFailed = (reviewer && queue.isError) || (can('exam.view') && exams.isError)
  const attention = attentionItems({ queue: queue.data?.length ?? 0, exams: exams.data ?? [], now: new Date(), can })
  return (
    <div>
      <PageHeader
        title={`Hello, ${user?.name.split(' ')[0] ?? ''}`}
        description={`${ROLE_LABEL[user?.role ?? '']} · DIU Admission console`}
      />
      <Card className="mb-6" data-testid="home-attention">
        <CardHeader title="Needs your attention" description="What to look at first today" />
        <CardBody className="grid gap-2">
          {attentionLoading ? (
            <>
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </>
          ) : attentionFailed ? (
            <Alert
              tone="danger"
              title="Couldn't load what needs your attention"
              action={
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    if (queue.isError) void queue.refetch()
                    if (exams.isError) void exams.refetch()
                  }}
                >
                  Retry
                </Button>
              }
            />
          ) : attention.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <CheckCircle2 className="size-4 text-accent" aria-hidden /> Nothing needs your attention
            </p>
          ) : (
            attention.map((a) => (
              <div
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="font-medium">{a.title}</p>
                  {a.detail ? <p className="text-xs text-muted-foreground">{a.detail}</p> : null}
                </div>
                <Button asChild size="sm" variant="secondary">
                  <Link to={a.to} viewTransition>
                    {a.cta} <ArrowRight />
                  </Link>
                </Button>
              </div>
            ))
          )}
          {queue.data && queue.data.length ? (
            <div className="mt-1 grid gap-1 border-t border-border pt-3">
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">First in the queue</p>
              {queue.data.slice(0, 3).map((q) => (
                <Link
                  key={q.id}
                  to={`/questions/${q.id}`}
                  className="flex items-center justify-between gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                >
                  <span className="truncate">{q.stem}</span>
                  <StatusBadge value={q.status} />
                </Link>
              ))}
            </div>
          ) : null}
        </CardBody>
      </Card>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {can('question.view') ? (
          <Link to="/questions" className={statLink}>
            <Stat label="Approved questions (in scope)" value={approved} />
          </Link>
        ) : null}
        {can('question.write') ? (
          <Link to="/questions" className={statLink}>
            <Stat label="My questions" value={(mine.data?.meta?.total as number | undefined) ?? '—'} />
          </Link>
        ) : null}
        {can('exam.view') ? (
          <Link to="/exams" className={statLink}>
            <Stat label="Active exams" value={active.length} />
          </Link>
        ) : null}
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        {can('question.view') ? <Recommendations /> : null}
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
                        <Link to={`/results?exam=${e.id}`} aria-label={`Results for ${e.title}`}>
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
