import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { CheckCircle2 } from 'lucide-react'
import type { CandidateExam } from '@diu/schemas'
import { Button, Card } from '@diu/ui'
import { api } from '../lib/api'
import { fmtDateTime } from '../lib/format'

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
    <Card className="mx-auto grid max-w-md gap-4 p-8 text-center" data-testid="submitted">
      <CheckCircle2 className="mx-auto size-12 text-success" />
      <h1 className="text-xl font-semibold">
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
