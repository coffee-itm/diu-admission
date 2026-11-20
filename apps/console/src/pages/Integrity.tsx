import { useState } from 'react'
import { Link, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { CheckCircle2, ShieldAlert, XCircle } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  Field,
  PageHeader,
  ResponsiveTable,
  Select,
  Skeleton,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  Textarea,
  toast,
} from '@diu/ui'
import { api } from '../lib/api'
import { fmtDateTime, human } from '../lib/format'
import { ErrorBox, errMsg, StatusBadge, useSelectedExam } from '../app/common'
import { IntegrityExtras } from './ai'

type Row = {
  sessionId: string
  candidateName: string
  email: string
  programCode: string
  status: string
  riskScore: number
  riskLevel: string
  counts: Record<string, number>
  integrityStatus: string
  terminatedReason: string | null
  offlineTotalSec: number
}

export function IntegrityList() {
  const { examId, picker } = useSelectedExam()
  const [risk, setRisk] = useState('')
  const [status, setStatus] = useState('')
  const qs = new URLSearchParams({ ...(examId && { exam: examId }), ...(risk && { risk }), ...(status && { status }) })
  const q = useQuery({
    queryKey: ['integrity', qs.toString()],
    queryFn: () => api.get<Row[]>(`/integrity/sessions?${qs}`),
    enabled: !!examId,
  })
  return (
    <div>
      <PageHeader
        title="Integrity review"
        description="Sessions by risk. Open one to see the timeline and decide."
        actions={picker}
      />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={risk}
            onChange={(e) => setRisk(e.target.value)}
            aria-label="Risk"
            id="int-risk"
          >
            <option value="">Any risk</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            aria-label="Review status"
            id="int-status"
          >
            <option value="">Any status</option>
            {['pending_review', 'flagged', 'clear', 'cleared', 'suspicious', 'disqualified'].map((s) => (
              <option key={s} value={s}>
                {human(s)}
              </option>
            ))}
          </Select>
        </div>
        {q.isLoading ? (
          <Skeleton className="m-4 h-32" />
        ) : q.error ? (
          <div className="p-4">
            <ErrorBox error={q.error} retry={q.refetch} />
          </div>
        ) : (q.data ?? []).length === 0 ? (
          <div className="p-6">
            <EmptyState icon={<ShieldAlert />} title="No sessions" />
          </div>
        ) : (
          <ResponsiveTable
            caption="Sessions by risk"
            rows={q.data!}
            rowKey={(r) => r.sessionId}
            columns={[
              {
                key: 'candidate',
                header: 'Candidate',
                cell: (r) => (
                  <>
                    <Link
                      to={`/integrity/${r.sessionId}`}
                      className="font-medium hover:text-primary"
                      data-testid="int-row"
                    >
                      {r.candidateName}
                    </Link>
                    <p className="text-xs font-normal text-muted-foreground">{r.programCode}</p>
                  </>
                ),
                cardCell: (r) => (
                  <>
                    <Link
                      to={`/integrity/${r.sessionId}`}
                      className="font-medium hover:text-primary inline-flex min-h-11 items-center"
                    >
                      {r.candidateName}
                    </Link>
                    <p className="text-xs font-normal text-muted-foreground">{r.programCode}</p>
                  </>
                ),
              },
              {
                key: 'session',
                header: 'Session',
                cell: (r) => (
                  <>
                    <StatusBadge value={r.status} />
                    {r.terminatedReason ? (
                      <p className="mt-1 max-w-xs truncate text-xs text-muted-foreground">{r.terminatedReason}</p>
                    ) : null}
                  </>
                ),
              },
              {
                key: 'risk',
                header: 'Risk',
                cell: (r) => (
                  <>
                    <StatusBadge value={r.riskLevel} />{' '}
                    <span className="text-xs tabular-nums text-muted-foreground">{r.riskScore}</span>
                  </>
                ),
              },
              {
                key: 'violations',
                header: 'Top violations',
                className: 'text-xs text-muted-foreground',
                cell: (r) =>
                  Object.entries(r.counts)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 3)
                    .map(([k, v]) => `${human(k)} ×${v}`)
                    .join(', ') || '—',
              },
              { key: 'review', header: 'Review', cell: (r) => <StatusBadge value={r.integrityStatus} /> },
            ]}
          />
        )}
      </Card>
    </div>
  )
}

type Detail = Row & {
  startedAt: string
  submittedAt: string | null
  deadlineAt: string
  ip: string | null
  userAgent: string | null
  sebVerified: boolean
  resumeCount: number
  chainOk: boolean
  percentage: number | null
  events: Array<{ id: number; type: string; serverTs: string; payload: Record<string, unknown> }>
  disconnects: Array<{
    offlineAt: string
    onlineAt: string | null
    serverGapSec: number | null
    clientGapSec: number | null
    decision: string | null
  }>
  timePerQuestion: Array<{ index: number; section: string; timeMs: number; answered: boolean }>
  reviews: Array<{ id: string; decision: string; binding: boolean; note: string; createdAt: string; reviewer: string }>
  can: { decide: boolean; recommend: boolean }
  snapshots: Array<{ takenAt: string; flags: string[]; url: string | null }>
  aiExplanation: { summary: string; suggestedDecision: string } | null
}

export function IntegrityDetail() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['integrity-detail', id],
    queryFn: () => api.get<Detail>(`/integrity/sessions/${id}`),
  })
  const [decision, setDecision] = useState('cleared')
  const [note, setNote] = useState('')
  const m = useMutation({
    mutationFn: () => api.post<{ binding: boolean }>(`/integrity/sessions/${id}/review`, { decision, note }),
    onSuccess: (r) => (
      toast.success(r.binding ? 'Decision recorded' : 'Recommendation recorded'),
      setNote(''),
      void qc.invalidateQueries({ queryKey: ['integrity-detail', id] })
    ),
    onError: (e) => toast.error(errMsg(e)),
  })
  if (q.isLoading) return <Skeleton className="h-96" />
  if (q.error) return <ErrorBox error={q.error} retry={q.refetch} />
  const d = q.data!
  return (
    <div>
      <PageHeader
        breadcrumb={<Link to="/integrity">Integrity</Link>}
        title={d.candidateName}
        description={`${d.programCode} · ${d.email}`}
        actions={
          <>
            <StatusBadge value={d.status} />
            <StatusBadge value={d.riskLevel} />
            <StatusBadge value={d.integrityStatus} />
          </>
        }
      />
      {!d.chainOk ? (
        <Alert tone="danger" className="mb-4" title="Event log hash chain is broken">
          The event history for this session may have been altered.
        </Alert>
      ) : null}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="grid min-w-0 grid-cols-1 gap-6">
          <Card>
            <CardHeader
              title="Time per question"
              description="Very short times across many items can indicate outside help."
            />
            <CardBody className="h-56">
              <ResponsiveContainer>
                <BarChart data={d.timePerQuestion.map((t) => ({ ...t, sec: Math.round(t.timeMs / 100) / 10 }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis dataKey="index" tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} />
                  <YAxis tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }} unit="s" />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--surface-raised)',
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                    }}
                  />
                  <Bar dataKey="sec" fill="var(--primary)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardBody>
          </Card>
          <Card>
            <CardHeader
              title="Event timeline"
              description={`${d.events.length} events · hash chain ${d.chainOk ? 'verified' : 'BROKEN'}`}
            />
            <CardBody className="max-h-[28rem] overflow-auto" tabIndex={0} role="region" aria-label="Event timeline">
              <ol className="grid gap-1 text-sm" data-testid="timeline">
                {d.events.map((e) => (
                  <li
                    key={e.id}
                    className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3 border-b border-border py-1.5 last:border-0"
                  >
                    <span className="font-mono text-xs text-muted-foreground">
                      {new Date(e.serverTs).toLocaleTimeString()}
                    </span>
                    <span className="break-words">
                      <Badge
                        tone={e.payload.action === 'terminate' ? 'danger' : e.payload.action ? 'warning' : 'neutral'}
                      >
                        {human(e.type)}
                      </Badge>{' '}
                      <span className="text-xs text-muted-foreground">
                        {Object.entries(e.payload)
                          .filter(([k]) => !['source'].includes(k))
                          .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
                          .join(' · ')}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Disconnections" />
            <Table label="Disconnections">
              <THead>
                <TR>
                  <TH>Offline</TH>
                  <TH>Back online</TH>
                  <TH>Server gap</TH>
                  <TH>Client gap</TH>
                  <TH>Decision</TH>
                </TR>
              </THead>
              <TBody>
                {d.disconnects.length === 0 ? (
                  <TR>
                    <TD colSpan={5} className="py-6 text-center text-muted-foreground">
                      None
                    </TD>
                  </TR>
                ) : null}
                {d.disconnects.map((x, i) => (
                  <TR key={i}>
                    <TD>{fmtDateTime(x.offlineAt)}</TD>
                    <TD>{fmtDateTime(x.onlineAt)}</TD>
                    <TD>{x.serverGapSec ?? '—'}s</TD>
                    <TD>{x.clientGapSec ?? '—'}s</TD>
                    <TD>
                      <StatusBadge value={x.decision} />
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-6">
          <IntegrityExtras sessionId={d.sessionId} initial={d.aiExplanation} snapshots={d.snapshots} />
          <Card>
            <CardHeader title="Session" />
            <CardBody className="grid gap-2 text-sm">
              <p>
                <span className="text-muted-foreground">Started</span> {fmtDateTime(d.startedAt)}
              </p>
              <p>
                <span className="text-muted-foreground">Ended</span> {fmtDateTime(d.submittedAt)}
              </p>
              {d.terminatedReason ? (
                <p className="break-words">
                  <span className="text-muted-foreground">Reason</span> {d.terminatedReason}
                </p>
              ) : null}
              <p>
                <span className="text-muted-foreground">Risk score</span> {d.riskScore}
              </p>
              <p>
                <span className="text-muted-foreground">Offline total</span> {d.offlineTotalSec}s · resumed{' '}
                {d.resumeCount}×
              </p>
              <p>
                <span className="text-muted-foreground">SEB verified</span>{' '}
                {d.sebVerified ? (
                  <CheckCircle2 className="inline size-4 text-success" />
                ) : (
                  <XCircle className="inline size-4 text-muted-foreground" />
                )}
              </p>
              <p className="break-all text-xs text-muted-foreground">
                {d.ip} · {d.userAgent}
              </p>
              <ul className="mt-2 grid gap-1">
                {Object.entries(d.counts).map(([k, v]) => (
                  <li key={k} className="flex justify-between">
                    <span>{human(k)}</span>
                    <span className="tabular-nums">{v}</span>
                  </li>
                ))}
              </ul>
            </CardBody>
          </Card>
          {d.can.recommend ? (
            <Card className="border-primary">
              <CardHeader
                title={d.can.decide ? 'Decision' : 'Recommendation'}
                description={
                  d.can.decide
                    ? 'Disqualified results are excluded from merit lists and released as a notice.'
                    : 'Department Heads recommend; a Dean decides.'
                }
              />
              <CardBody className="grid gap-3">
                <Field label="Decision">
                  {(p) => (
                    <Select
                      {...p}
                      id="int-decision"
                      data-testid="int-decision"
                      value={decision}
                      onChange={(e) => setDecision(e.target.value)}
                    >
                      <option value="cleared">Cleared</option>
                      <option value="suspicious">Suspicious</option>
                      <option value="disqualified">Disqualified</option>
                    </Select>
                  )}
                </Field>
                <Field label="Note (required)">
                  {(p) => (
                    <Textarea
                      {...p}
                      id="int-note"
                      data-testid="int-note"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                    />
                  )}
                </Field>
                <Button
                  onClick={() => m.mutate()}
                  disabled={note.trim().length < 3}
                  loading={m.isPending}
                  id="int-save"
                  data-testid="int-save"
                >
                  Record
                </Button>
              </CardBody>
            </Card>
          ) : null}
          {d.reviews.length ? (
            <Card>
              <CardHeader title="Review history" />
              <CardBody className="grid gap-2 text-sm">
                {d.reviews.map((r) => (
                  <div key={r.id}>
                    <p>
                      <strong>{r.reviewer}</strong> · {human(r.decision)}{' '}
                      {r.binding ? '' : <Badge tone="outline">recommendation</Badge>}
                    </p>
                    <p className="text-muted-foreground">{r.note}</p>
                    <p className="text-xs text-muted-foreground">{fmtDateTime(r.createdAt)}</p>
                  </div>
                ))}
              </CardBody>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  )
}
