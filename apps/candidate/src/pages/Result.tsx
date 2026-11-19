import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Award, Clock } from 'lucide-react'
import type { CandidateResult } from '@diu/schemas'
import { Alert, Badge, Button, Card, Skeleton } from '@diu/ui'
import { api, ApiError } from '../lib/api'
import { fmtDateTime } from '../lib/format'

const ELIG = {
  ELIGIBLE: { label: 'Eligible', tone: 'success' as const, text: 'You meet the requirements for admission.' },
  CONDITIONALLY_ELIGIBLE: {
    label: 'Conditionally eligible',
    tone: 'warning' as const,
    text: 'You may be considered for admission after additional review.',
  },
  NOT_ELIGIBLE: {
    label: 'Not eligible',
    tone: 'danger' as const,
    text: 'You did not meet the minimum requirements this time.',
  },
}

export function Result() {
  const [params] = useSearchParams()
  const exam = params.get('exam')
  const q = useQuery({
    queryKey: ['result', exam],
    queryFn: () => api.get<CandidateResult>(`/candidate/result${exam ? `?exam=${exam}` : ''}`),
    retry: false,
  })
  if (q.isLoading) return <Skeleton className="h-64" />
  if (q.error) {
    const e = q.error as ApiError
    const releaseAt = (e.details as { releaseAt?: string } | undefined)?.releaseAt
    return (
      <Card className="mx-auto grid max-w-md gap-4 p-8 text-center" data-testid="result-withheld">
        <Clock className="mx-auto size-10 text-primary" />
        <h1 className="text-xl font-semibold">
          {e.code === 'RESULT_WITHHELD' ? 'Results are not published yet' : 'No result found'}
        </h1>
        {releaseAt ? (
          <p className="text-muted-foreground">
            They will be published on <strong className="text-foreground">{fmtDateTime(releaseAt)}</strong>.
          </p>
        ) : null}
        <Button asChild variant="secondary">
          <Link to="/dashboard">Back to dashboard</Link>
        </Button>
      </Card>
    )
  }
  const r = q.data!
  if (r.disqualified)
    return (
      <Card className="mx-auto grid max-w-lg gap-4 p-8" data-testid="result-disqualified">
        <h1 className="text-xl font-semibold">{r.examTitle}</h1>
        <Alert tone="danger" title="Disqualified for an integrity violation">
          {r.notice}
        </Alert>
      </Card>
    )
  const e = ELIG[r.eligibility!]
  return (
    <div className="grid gap-4" data-testid="result">
      <Card className="p-6">
        <p className="text-sm text-muted-foreground">
          {r.examTitle} · published {fmtDateTime(r.releasedAt)}
        </p>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-5xl font-semibold tabular-nums" data-testid="result-percentage">
              {r.percentage!.toFixed(2)}%
            </p>
            <p className="text-sm text-muted-foreground">
              {r.totalScore} of {r.totalQuestions} correct
            </p>
          </div>
          <Badge tone={e.tone} className="px-3 py-1 text-sm" data-testid="result-eligibility">
            <Award className="size-4" /> {e.label}
          </Badge>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">{e.text}</p>
      </Card>
      <Card className="p-6">
        <h2 className="mb-4 font-semibold">Section breakdown</h2>
        <ul className="grid gap-4">
          {r.sections.map((s) => (
            <li key={s.code}>
              <div className="mb-1 flex justify-between text-sm">
                <span>{s.name}</span>
                <span className={s.failed ? 'text-danger' : 'text-muted-foreground'}>
                  {s.correct}/{s.total} · {s.percent}%
                </span>
              </div>
              <div
                className="h-2 overflow-hidden rounded-full bg-muted"
                role="progressbar"
                aria-valuenow={s.percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={s.name}
              >
                <div
                  className={s.failed ? 'h-full bg-danger' : 'h-full bg-primary'}
                  style={{ width: `${s.percent}%` }}
                />
              </div>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  )
}
