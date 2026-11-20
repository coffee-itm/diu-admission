import { useQuery } from '@tanstack/react-query'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import {
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  PageHeader,
  Skeleton,
  Stat,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
} from '@diu/ui'
import { api } from '../lib/api'
import { pct } from '../lib/format'
import { ErrorBox, useSelectedExam } from '../app/common'
import { InsightsCard } from './ai'

const tip = {
  contentStyle: {
    background: 'var(--surface-raised)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    color: 'var(--foreground)',
  },
}
const axis = { tick: { fontSize: 11, fill: 'var(--muted-foreground)' } }

export function Analytics() {
  const { examId, picker } = useSelectedExam()
  const get = <T,>(path: string) => ({
    queryKey: ['analytics', path, examId],
    queryFn: () => api.get<T>(`/analytics/${path}?exam=${examId}`),
    enabled: !!examId,
  })
  const summary = useQuery(
    get<{
      registrations: number
      verified: number
      started: number
      completed: number
      completionRate: number
      avgPercent: number | null
      eligible: number
      conditional: number
      notEligible: number
      disqualified: number
      asOf: string | null
    } | null>('summary'),
  )
  const sections = useQuery(get<Array<{ code: string; name: string; avg: number }>>('sections'))
  const dist = useQuery(get<Array<{ range: string; n: number }>>('distribution'))
  const progs = useQuery(
    get<
      Array<{
        code: string
        name: string
        registered: number
        completed: number
        avgPercent: number | null
        eligible: number
      }>
    >('programs'),
  )
  const timeline = useQuery(get<Array<{ at: string; n: number }>>('timeline'))
  const integrity = useQuery(get<Array<{ level: string; n: number }>>('integrity'))
  const items = useQuery(
    get<
      Array<{
        id: string
        stem: string
        section: string
        difficulty: string
        served: number
        correct_pct: number
        avg_time_ms: number
      }>
    >('items'),
  )
  const s = summary.data
  return (
    <div>
      <PageHeader
        title="Analytics"
        description={`Scoped to your faculty/department.${s?.asOf ? ` Updated ${new Date(s.asOf).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (refreshes every minute).` : ''}`}
        actions={picker}
      />
      {!examId ? (
        <EmptyState title="No exam selected" />
      ) : summary.isLoading ? (
        <Skeleton className="h-64" />
      ) : summary.error && !s ? (
        <ErrorBox error={summary.error} retry={summary.refetch} />
      ) : (
        <div className="grid grid-cols-1 gap-6">
          <InsightsCard examId={examId} />
          {s ? (
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7" data-testid="analytics-cards">
              <Stat label="Registrations" value={s.registrations} />
              <Stat label="Verified" value={s.verified} />
              <Stat label="Started" value={s.started} />
              <Stat label="Completed" value={s.completed} />
              <Stat label="Completion rate" value={`${s.completionRate}%`} />
              <Stat label="Average score" value={pct(s.avgPercent)} />
              <Stat label="Eligible" value={s.eligible} tone="success" />
            </div>
          ) : null}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader title="Section averages" />
              <CardBody className="h-64">
                <ResponsiveContainer>
                  <BarChart data={sections.data ?? []} layout="vertical" margin={{ left: 24 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis type="number" domain={[0, 100]} unit="%" {...axis} />
                    <YAxis type="category" dataKey="code" width={70} {...axis} />
                    <Tooltip {...tip} />
                    <Bar dataKey="avg" fill="var(--primary)" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Score distribution" />
              <CardBody className="h-64">
                <ResponsiveContainer>
                  <BarChart data={dist.data ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="range" {...axis} />
                    <YAxis allowDecimals={false} {...axis} />
                    <Tooltip {...tip} />
                    <Bar dataKey="n" name="Candidates" fill="var(--accent)" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Eligibility" />
              <CardBody className="h-64">
                {s ? (
                  <ResponsiveContainer>
                    <PieChart>
                      <Pie
                        data={[
                          { name: 'Eligible', v: s.eligible },
                          { name: 'Conditional', v: s.conditional },
                          { name: 'Not eligible', v: s.notEligible },
                          { name: 'Disqualified', v: s.disqualified },
                        ]}
                        dataKey="v"
                        nameKey="name"
                        innerRadius={55}
                        outerRadius={85}
                        paddingAngle={2}
                      >
                        {['var(--success)', 'var(--warning)', 'var(--muted-foreground)', 'var(--danger)'].map((c) => (
                          <Cell key={c} fill={c} />
                        ))}
                      </Pie>
                      <Tooltip {...tip} />
                    </PieChart>
                  </ResponsiveContainer>
                ) : null}
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Submissions over time" />
              <CardBody className="h-64">
                <ResponsiveContainer>
                  <LineChart
                    data={(timeline.data ?? []).map((t) => ({
                      ...t,
                      label: new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="label" {...axis} />
                    <YAxis allowDecimals={false} {...axis} />
                    <Tooltip {...tip} />
                    <Line
                      type="monotone"
                      dataKey="n"
                      name="Submissions"
                      stroke="var(--primary)"
                      strokeWidth={2}
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Integrity risk" />
              <CardBody className="h-64">
                <ResponsiveContainer>
                  <BarChart data={integrity.data ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis dataKey="level" {...axis} />
                    <YAxis allowDecimals={false} {...axis} />
                    <Tooltip {...tip} />
                    <Bar dataKey="n" name="Sessions" radius={[3, 3, 0, 0]}>
                      {(integrity.data ?? []).map((r) => (
                        <Cell
                          key={r.level}
                          fill={
                            r.level === 'high'
                              ? 'var(--danger)'
                              : r.level === 'medium'
                                ? 'var(--warning)'
                                : 'var(--success)'
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Programs" />
              <Table label="Programs">
                <THead>
                  <TR>
                    <TH>Program</TH>
                    <TH>Registered</TH>
                    <TH>Completed</TH>
                    <TH>Avg %</TH>
                    <TH>Eligible</TH>
                  </TR>
                </THead>
                <TBody>
                  {(progs.data ?? []).map((p) => (
                    <TR key={p.code}>
                      <TD title={p.name}>{p.code}</TD>
                      <TD className="tabular-nums">{p.registered}</TD>
                      <TD className="tabular-nums">{p.completed}</TD>
                      <TD className="tabular-nums">{pct(p.avgPercent)}</TD>
                      <TD className="tabular-nums">{p.eligible}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
          </div>
          <Card>
            <CardHeader title="Question statistics" description="Lowest % correct first — candidates for revision." />
            <Table label="Question statistics">
              <THead>
                <TR>
                  <TH>Question</TH>
                  <TH>Section</TH>
                  <TH>Served</TH>
                  <TH>% correct</TH>
                  <TH>Avg time</TH>
                </TR>
              </THead>
              <TBody>
                {(items.data ?? []).slice(0, 50).map((i) => (
                  <TR key={i.id}>
                    <TD className="max-w-md truncate">{i.stem}</TD>
                    <TD>
                      {i.section} · {i.difficulty}
                    </TD>
                    <TD className="tabular-nums">{i.served}</TD>
                    <TD className="tabular-nums">{i.correct_pct}%</TD>
                    <TD className="tabular-nums">{Math.round(i.avg_time_ms / 1000)}s</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
        </div>
      )}
    </div>
  )
}
