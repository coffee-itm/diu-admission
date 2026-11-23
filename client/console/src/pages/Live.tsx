import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Clock, MessageSquareWarning, RotateCcw, Volume2, VolumeX, Wifi } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  cn,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
  Skeleton,
  Stat,
  Table,
  TBody,
  TD,
  TH,
  THead,
  TR,
  toast,
} from '@diu/ui'
import { api } from '../lib/api'
import { useCan } from '../lib/auth'
import { human, mmss } from '../lib/format'
import { useConsoleSocket, type Alert as LiveAlert } from '../lib/useConsoleSocket'
import { ErrorBox, errMsg, StatusBadge, useSelectedExam } from '../app/common'

type Row = {
  sessionId: string
  candidateName: string
  email: string
  programCode: string
  status: string
  answered: number
  total: number
  timeLeftSec: number
  riskScore: number
  riskLevel: string
  violations: number
  counts: Record<string, number>
  resumeCount: number
}
type Data = {
  exam: { id: string; title: string; status: string; reconnectLimitSec: number }
  counters: Record<string, number>
  sessions: Row[]
}
type ActionKind = 'warn' | 'terminate' | 'extend' | 'allow-reconnect'

export function Live() {
  const { examId, picker } = useSelectedExam()
  const can = useCan()
  const qc = useQueryClient()
  const [alerts, setAlerts] = useState<LiveAlert[]>([])
  const [sound, setSound] = useState(false)
  const [filter, setFilter] = useState({ status: '', risk: '', alert: '' })
  const [action, setAction] = useState<{ kind: ActionKind; row: Row } | null>(null)
  const q = useQuery({
    queryKey: ['live', examId],
    queryFn: () => api.get<Data>(`/live/exams/${examId}/sessions`),
    enabled: !!examId,
    refetchInterval: 5000,
  })
  const connected = useConsoleSocket(examId, (a) => {
    setAlerts((prev) => [a, ...prev].slice(0, 200))
    if (sound && (a.action === 'terminate' || a.kind === 'offline'))
      new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=')
        .play()
        .catch(() => undefined)
  })
  // Coalesce refetches triggered by alerts.
  useEffect(() => {
    if (!alerts.length) return
    const t = setTimeout(() => void qc.invalidateQueries({ queryKey: ['live', examId] }), 800)
    return () => clearTimeout(t)
  }, [alerts, qc, examId])
  const rows = (q.data?.sessions ?? []).filter(
    (r) => (!filter.status || r.status === filter.status) && (!filter.risk || r.riskLevel === filter.risk),
  )
  const byId = new Map((q.data?.sessions ?? []).map((r) => [r.sessionId, r]))
  const shownAlerts = alerts.filter((a) => !filter.alert || a.kind === filter.alert)
  const c = q.data?.counters
  return (
    <div>
      <PageHeader
        title="Live console"
        description={
          <span className="flex items-center gap-2">
            <span className={cn('size-2 rounded-full', connected ? 'bg-success' : 'bg-danger')} />{' '}
            {connected ? 'Live' : 'Reconnecting…'} · refreshes every 5 s
          </span>
        }
        actions={
          <>
            {picker}
            {can('live.act') && c?.offline ? (
              <Button
                variant="secondary"
                onClick={() => {
                  const reason = prompt('Reason for allowing every offline candidate to reconnect (e.g. ISP outage):')
                  if (reason && reason.length >= 3)
                    void api
                      .post<{ allowed: number }>(`/live/exams/${examId}/allow-reconnect-all`, { reason })
                      .then((r) => toast.success(`${r.allowed} sessions allowed`))
                      .catch((e) => toast.error(errMsg(e)))
                }}
                id="allow-all"
              >
                <Wifi /> Allow all offline
              </Button>
            ) : null}
          </>
        }
      />
      {!examId ? (
        <EmptyState title="No exam selected" />
      ) : q.isLoading ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <ErrorBox error={q.error} retry={q.refetch} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" data-testid="live-counters">
            <Stat label="Registered" value={c!.registered} />
            <Stat label="Started" value={c!.started} />
            <Stat label="Online" value={c!.online} tone="success" />
            <Stat label="Offline" value={c!.offline} tone={c!.offline ? 'danger' : undefined} />
            <Stat label="Submitted" value={c!.submitted} />
            <Stat label="Terminated" value={c!.terminated} tone={c!.terminated ? 'danger' : undefined} />
          </div>
          <div className="mt-6 grid gap-4 xl:grid-cols-[1fr_22rem]">
            <Card className="min-w-0">
              <div className="flex flex-wrap gap-2 border-b border-border p-3">
                <Select
                  className="w-full min-w-0 sm:w-auto"
                  value={filter.status}
                  onChange={(e) => setFilter({ ...filter, status: e.target.value })}
                  aria-label="Status filter"
                  id="live-status"
                >
                  <option value="">All statuses</option>
                  {['online', 'offline', 'submitted', 'expired', 'terminated', 'disqualified'].map((s) => (
                    <option key={s} value={s}>
                      {human(s)}
                    </option>
                  ))}
                </Select>
                <Select
                  className="w-full min-w-0 sm:w-auto"
                  value={filter.risk}
                  onChange={(e) => setFilter({ ...filter, risk: e.target.value })}
                  aria-label="Risk filter"
                  id="live-risk"
                >
                  <option value="">Any risk</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </Select>
              </div>
              <Table label="Live sessions">
                <THead>
                  <TR>
                    <TH>Candidate</TH>
                    <TH>Status</TH>
                    <TH>Progress</TH>
                    <TH>Time left</TH>
                    <TH>Risk</TH>
                    <TH>Violations</TH>
                    {can('live.act') ? <TH>Actions</TH> : null}
                  </TR>
                </THead>
                <TBody>
                  {rows.length === 0 ? (
                    <TR>
                      <TD colSpan={7} className="py-8 text-center text-muted-foreground">
                        No sessions
                      </TD>
                    </TR>
                  ) : null}
                  {rows.map((r) => (
                    <TR key={r.sessionId} data-testid="live-row">
                      <TD>
                        <p className="font-medium">{r.candidateName}</p>
                        <p className="text-xs text-muted-foreground">
                          {r.programCode} · {r.email}
                        </p>
                      </TD>
                      <TD>
                        <StatusBadge value={r.status} />
                        {r.resumeCount ? (
                          <span className="ml-1 text-xs text-muted-foreground">↻{r.resumeCount}</span>
                        ) : null}
                      </TD>
                      <TD className="tabular-nums">
                        {r.answered}/{r.total}
                      </TD>
                      <TD className="font-mono tabular-nums">
                        {['online', 'offline'].includes(r.status) ? mmss(r.timeLeftSec) : '—'}
                      </TD>
                      <TD>
                        <StatusBadge value={r.riskLevel} />{' '}
                        <span className="text-xs text-muted-foreground">{r.riskScore}</span>
                      </TD>
                      <TD
                        className="tabular-nums"
                        title={Object.entries(r.counts)
                          .map(([k, v]) => `${human(k)}: ${v}`)
                          .join(', ')}
                      >
                        {r.violations}
                      </TD>
                      {can('live.act') ? (
                        <TD>
                          {['online', 'offline'].includes(r.status) ? (
                            <div className="flex gap-1">
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label="Warn"
                                title="Warn"
                                onClick={() => setAction({ kind: 'warn', row: r })}
                                data-testid="act-warn"
                              >
                                <MessageSquareWarning />
                              </Button>
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                aria-label="Extend time"
                                title="Extend time"
                                onClick={() => setAction({ kind: 'extend', row: r })}
                                data-testid="act-extend"
                              >
                                <Clock />
                              </Button>
                              {r.status === 'offline' ? (
                                <Button
                                  size="icon-sm"
                                  variant="ghost"
                                  aria-label="Allow reconnect"
                                  title="Allow reconnect"
                                  onClick={() => setAction({ kind: 'allow-reconnect', row: r })}
                                >
                                  <RotateCcw />
                                </Button>
                              ) : null}
                              <Button
                                size="icon-sm"
                                variant="ghost"
                                className="text-danger"
                                aria-label="Terminate"
                                title="Terminate"
                                onClick={() => setAction({ kind: 'terminate', row: r })}
                                data-testid="act-terminate"
                              >
                                <Ban />
                              </Button>
                            </div>
                          ) : null}
                        </TD>
                      ) : null}
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Card>
            <Card className="self-start">
              <CardHeader
                title="Alerts"
                action={
                  <div className="flex gap-1">
                    <Select
                      className="h-8 w-auto text-xs"
                      value={filter.alert}
                      onChange={(e) => setFilter({ ...filter, alert: e.target.value })}
                      aria-label="Alert filter"
                    >
                      <option value="">All</option>
                      <option value="violation">Violations</option>
                      <option value="offline">Offline</option>
                      <option value="terminated">Terminated</option>
                      <option value="submitted">Submitted</option>
                    </Select>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      onClick={() => setSound(!sound)}
                      aria-label={sound ? 'Mute' : 'Sound on'}
                    >
                      {sound ? <Volume2 /> : <VolumeX />}
                    </Button>
                  </div>
                }
              />
              <CardBody className="max-h-[60vh] overflow-auto">
                <ul className="grid gap-2 text-sm" data-testid="alert-feed" aria-live="polite">
                  {shownAlerts.length === 0 ? <li className="text-muted-foreground">Waiting for events…</li> : null}
                  {shownAlerts.map((a, i) => (
                    <li key={i} className="rounded-md border border-border p-2">
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          tone={
                            a.kind === 'violation'
                              ? a.action === 'terminate'
                                ? 'danger'
                                : 'warning'
                              : a.kind === 'offline'
                                ? 'danger'
                                : a.kind === 'terminated' || a.kind === 'disqualified'
                                  ? 'danger'
                                  : 'neutral'
                          }
                        >
                          {human(a.type ?? a.kind)}
                        </Badge>
                        <span className="text-xs text-muted-foreground">{new Date(a.at).toLocaleTimeString()}</span>
                      </div>
                      <p className="mt-1 truncate text-xs text-muted-foreground">
                        {byId.get(a.sessionId)?.candidateName ?? a.sessionId.slice(-6)}
                        {a.action ? ` · ${human(a.action)}` : ''}
                      </p>
                    </li>
                  ))}
                </ul>
              </CardBody>
            </Card>
          </div>
        </>
      )}
      {action ? (
        <ActionDialog
          action={action}
          onClose={() => setAction(null)}
          onDone={() => void qc.invalidateQueries({ queryKey: ['live', examId] })}
        />
      ) : null}
    </div>
  )
}

function ActionDialog({
  action,
  onClose,
  onDone,
}: {
  action: { kind: ActionKind; row: Row }
  onClose: () => void
  onDone: () => void
}) {
  const [text, setText] = useState('')
  const [minutes, setMinutes] = useState(5)
  const m = useMutation({
    mutationFn: () => {
      const id = action.row.sessionId
      if (action.kind === 'warn') return api.post(`/live/sessions/${id}/warn`, { message: text })
      if (action.kind === 'extend') return api.post(`/live/sessions/${id}/extend`, { minutes, reason: text })
      if (action.kind === 'terminate') return api.post(`/live/sessions/${id}/terminate`, { reason: text })
      return api.post(`/live/sessions/${id}/allow-reconnect`, { reason: text })
    },
    onSuccess: () => (toast.success('Done — recorded in the audit log'), onDone(), onClose()),
    onError: (e) => toast.error(errMsg(e)),
  })
  const titles: Record<ActionKind, string> = {
    warn: 'Send a warning',
    extend: 'Extend time',
    terminate: 'Terminate exam',
    'allow-reconnect': 'Allow reconnect',
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        title={titles[action.kind]}
        description={`${action.row.candidateName} · ${action.row.programCode}`}
      >
        {action.kind === 'extend' ? (
          <Field label="Minutes">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={1}
                max={120}
                value={minutes}
                onChange={(e) => setMinutes(Number(e.target.value))}
                id="act-minutes"
              />
            )}
          </Field>
        ) : null}
        <Field label={action.kind === 'warn' ? 'Message shown to the candidate' : 'Reason (audited)'}>
          {(p) => (
            <Input {...p} id="act-text" data-testid="act-text" value={text} onChange={(e) => setText(e.target.value)} />
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={action.kind === 'terminate' ? 'danger' : 'primary'}
            disabled={text.trim().length < 3}
            loading={m.isPending}
            onClick={() => m.mutate()}
            id="act-confirm"
            data-testid="act-confirm"
          >
            {titles[action.kind]}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
