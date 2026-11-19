import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import type { ResultRow } from '@diu/schemas'
import {
  Button,
  Card,
  EmptyState,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  toast,
} from '@diu/ui'
import { api } from '../lib/api'
import { human, mmss } from '../lib/format'
import { ErrorBox, errMsg, StatusBadge, useSelectedExam } from '../app/common'
import { usePrograms } from './Org'

export function Results() {
  const { examId, exam, picker } = useSelectedExam()
  const programs = usePrograms()
  const [f, setF] = useState({ program: '', eligibility: '', q: '' })
  const [page, setPage] = useState(0)
  const qs = new URLSearchParams({
    ...(examId && { exam: examId }),
    ...(f.program && { program: f.program }),
    ...(f.eligibility && { eligibility: f.eligibility }),
    ...(f.q && { q: f.q }),
    limit: '50',
    cursor: String(page * 50),
  })
  const q = useQuery({
    queryKey: ['results', qs.toString()],
    queryFn: () => api.getEnvelope<ResultRow[]>(`/results?${qs}`),
    enabled: !!examId,
  })
  const exportCsv = async () => {
    try {
      const csv = (
        await api.request<string>(
          'GET',
          `/results/export.csv?exam=${examId}${f.program ? `&program=${f.program}` : ''}`,
          undefined,
          {
            text: true,
            timeoutMs: 120_000,
          },
        )
      ).data
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }))
      const a = Object.assign(document.createElement('a'), {
        href: url,
        download: `results-${exam?.title ?? examId}.csv`,
      })
      a.click()
      URL.revokeObjectURL(url)
    } catch (e) {
      toast.error(errMsg(e))
    }
  }
  return (
    <div>
      <PageHeader
        title="Results & merit lists"
        description={exam?.releasedAt ? 'Released' : 'Preview — candidates cannot see these until the release time.'}
        actions={
          <>
            {picker}
            <Button variant="secondary" onClick={exportCsv} disabled={!examId} id="export-csv" data-testid="export-csv">
              <Download /> Export CSV
            </Button>
          </>
        }
      />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <Input
            placeholder="Search name or email…"
            className="w-full sm:w-64"
            value={f.q}
            onChange={(e) => (setPage(0), setF({ ...f, q: e.target.value }))}
            id="res-search"
            aria-label="Search"
          />
          <Select
            className="w-auto"
            value={f.program}
            onChange={(e) => (setPage(0), setF({ ...f, program: e.target.value }))}
            aria-label="Program"
            id="res-program"
          >
            <option value="">All programs</option>
            {(programs ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.code} — {p.name}
              </option>
            ))}
          </Select>
          <Select
            className="w-auto"
            value={f.eligibility}
            onChange={(e) => (setPage(0), setF({ ...f, eligibility: e.target.value }))}
            aria-label="Eligibility"
            id="res-elig"
          >
            <option value="">Any eligibility</option>
            {['ELIGIBLE', 'CONDITIONALLY_ELIGIBLE', 'NOT_ELIGIBLE'].map((x) => (
              <option key={x} value={x}>
                {human(x.toLowerCase())}
              </option>
            ))}
          </Select>
        </div>
        {!examId ? (
          <div className="p-6">
            <EmptyState title="No exam selected" />
          </div>
        ) : q.isLoading ? (
          <Skeleton className="m-4 h-48" />
        ) : q.error ? (
          <div className="p-4">
            <ErrorBox error={q.error} />
          </div>
        ) : q.data!.data.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No results yet">Results appear as candidates submit.</EmptyState>
          </div>
        ) : (
          <>
            <Table>
              <THead>
                <TR>
                  <TH>Rank</TH>
                  <TH>Candidate</TH>
                  <TH>Program</TH>
                  <TH>Score</TH>
                  <TH>%</TH>
                  <TH>Eligibility</TH>
                  <TH>Time</TH>
                  <TH>Integrity</TH>
                  <TH>Status</TH>
                </TR>
              </THead>
              <TBody>
                {q.data!.data.map((r) => (
                  <TR key={r.id} data-testid="result-row">
                    <TD className="tabular-nums font-semibold">{r.rank ?? '—'}</TD>
                    <TD>
                      <p className="font-medium">{r.candidateName}</p>
                      <p className="text-xs text-muted-foreground">{r.candidateEmail}</p>
                    </TD>
                    <TD>{r.programCode}</TD>
                    <TD className="tabular-nums">
                      {r.totalScore}/{r.totalQuestions}
                    </TD>
                    <TD className="tabular-nums">{r.percentage.toFixed(2)}</TD>
                    <TD>
                      <StatusBadge value={r.eligibility} />
                      {r.failedSections.length ? (
                        <p className="text-xs text-muted-foreground">Failed: {r.failedSections.join(', ')}</p>
                      ) : null}
                    </TD>
                    <TD className="font-mono tabular-nums">{mmss(r.timeTakenSec)}</TD>
                    <TD>
                      {r.disqualified ? (
                        <StatusBadge value="disqualified" />
                      ) : (
                        <StatusBadge value={r.integrityStatus} />
                      )}
                    </TD>
                    <TD>
                      <StatusBadge value={r.status} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <div className="flex items-center justify-between border-t border-border p-3 text-sm text-muted-foreground">
              <span>{q.data!.meta?.total as number} results</span>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={page === 0}
                  onClick={() => setPage(page - 1)}
                  id="res-prev"
                >
                  Previous
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!q.data!.meta?.nextCursor}
                  onClick={() => setPage(page + 1)}
                  id="res-next"
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>
    </div>
  )
}
