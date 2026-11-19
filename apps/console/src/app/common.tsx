import { useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router'
import type { ExamRow } from '@diu/schemas'
import { Alert, Badge, Button, Select } from '@diu/ui'
import { api, ApiError } from '../lib/api'
import { human, STATUS_TONE } from '../lib/format'

export function StatusBadge({ value }: { value: string | null | undefined }) {
  if (!value) return null
  return <Badge tone={STATUS_TONE[value] ?? 'neutral'}>{human(value)}</Badge>
}

export function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <Alert
      tone="danger"
      title="Something went wrong"
      action={
        retry ? (
          <Button size="sm" variant="secondary" onClick={retry}>
            Retry
          </Button>
        ) : undefined
      }
    >
      {error instanceof ApiError ? error.message : 'Unexpected error'}
    </Alert>
  )
}

export const errMsg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong')

export function useExams() {
  return useQuery({ queryKey: ['exams'], queryFn: () => api.get<ExamRow[]>('/exams') })
}

/** ?exam= picker shared by live / integrity / results / analytics; defaults to the most recent published exam. */
export function useSelectedExam() {
  const [params, setParams] = useSearchParams()
  const exams = useExams()
  const list = exams.data ?? []
  const fallback = list.find((e) => e.status !== 'draft') ?? list[0]
  const id = params.get('exam') ?? fallback?.id ?? null
  const exam = list.find((e) => e.id === id) ?? null
  const picker = (
    <Select
      id="exam-picker"
      data-testid="exam-picker"
      className="w-full sm:w-72"
      value={id ?? ''}
      onChange={(e) => {
        params.set('exam', e.target.value)
        setParams(params, { replace: true })
      }}
      aria-label="Exam"
    >
      {list.map((e) => (
        <option key={e.id} value={e.id}>
          {e.title} — {human(e.status)}
        </option>
      ))}
    </Select>
  )
  return { examId: id, exam, picker, loading: exams.isLoading }
}
