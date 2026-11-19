import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import type { CandidateExam } from '@diu/schemas'
import { Button, Card, Stepper } from '@diu/ui'
import { api } from '../lib/api'
import { fmtDateTime } from '../lib/format'
import { JOURNEY_STEPS } from '../lib/nextAction'

/** F-TS-08: "Exam submitted. Results will be published on <releaseAt>." Nothing else. */
export function Submitted() {
  const [params] = useSearchParams()
  const examId = params.get('exam')
  const q = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<{ exams: CandidateExam[] }>('/candidate/dashboard'),
  })
  const exam = q.data?.exams.find((e) => e.id === examId)
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined)
  return (
    <Card className="mx-auto grid w-full max-w-md gap-5 p-6 text-center sm:p-8" data-testid="submitted">
      <Stepper steps={JOURNEY_STEPS} current={2} label="Your progress" />
      <span aria-hidden className="mx-auto grid size-16 place-items-center rounded-full bg-success-soft text-success">
        <CheckCircle2 className="size-9" />
      </span>
      <h1 className="font-display text-xl font-bold tracking-tight">
        {params.get('expired') ? 'Time is up — exam submitted' : 'Exam submitted'}
      </h1>
      <p className="text-muted-foreground">
        Results will be published on <strong className="text-foreground">{fmtDateTime(exam?.releaseAt)}</strong>.
      </p>
      <Button asChild>
        <Link to="/dashboard" id="submitted-dashboard">
          Back to dashboard
        </Link>
      </Button>
    </Card>
  )
}
