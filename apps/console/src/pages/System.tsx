import { useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Field,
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
  Textarea,
  ThemeToggle,
  toast,
  getThemeStyle,
  setThemeStyle,
  Stat,
  EmptyState,
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
  Checkbox,
  Spinner,
  Breadcrumbs,
  Progress,
  ResponsiveTable,
  Stepper,
} from '@diu/ui'
import { api } from '../lib/api'
import { fmtDateTime, human } from '../lib/format'
import { ErrorBox, errMsg } from '../app/common'

export function Settings() {
  const general = useQuery({
    queryKey: ['settings', 'general'],
    queryFn: () => api.get<{ value: Record<string, string> }>('/settings/general'),
  })
  const results = useQuery({
    queryKey: ['settings', 'results'],
    queryFn: () => api.get<{ value: Record<string, string> }>('/settings/results'),
  })
  const [g, setG] = useState<Record<string, string> | null>(null)
  const [r, setR] = useState<Record<string, string> | null>(null)
  const [to, setTo] = useState('')
  const gv = g ?? general.data?.value ?? {}
  const rv = r ?? results.data?.value ?? {}
  const save = useMutation({
    mutationFn: ({ key, body }: { key: string; body: Record<string, string> }) => api.put(`/settings/${key}`, body),
    onSuccess: () => toast.success('Saved'),
    onError: (e) => toast.error(errMsg(e)),
  })
  const smtp = useMutation({
    mutationFn: () => api.post<{ ok: boolean; detail: string }>('/settings/smtp/test', { to }),
    onSuccess: (x) => (x.ok ? toast.success(`SMTP OK — test email queued (${x.detail})`) : toast.error(x.detail)),
    onError: (e) => toast.error(errMsg(e)),
  })
  return (
    <div>
      <PageHeader title="Settings" description="Admin only." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Branding" />
          <CardBody className="grid gap-3">
            <Field label="Institution name">
              {(p) => (
                <Input
                  {...p}
                  id="set-name"
                  value={gv.institutionName ?? ''}
                  onChange={(e) => setG({ ...gv, institutionName: e.target.value })}
                  placeholder="Daffodil International University"
                />
              )}
            </Field>
            <Field label="Console look">
              {(p) => (
                <Select
                  {...p}
                  id="set-style"
                  defaultValue={getThemeStyle()}
                  onChange={(e) => setThemeStyle(e.target.value as 'modern' | 'institutional')}
                >
                  <option value="modern">Modern</option>
                  <option value="institutional">Institutional</option>
                </Select>
              )}
            </Field>
            <div className="flex items-center gap-2 text-sm">
              Theme <ThemeToggle id="settings-theme-toggle" />
            </div>
            <Button
              className="justify-self-end"
              onClick={() => save.mutate({ key: 'general', body: gv })}
              id="set-general-save"
            >
              Save
            </Button>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Results" />
          <CardBody className="grid gap-3">
            <Field label="Disqualification notice shown to candidates">
              {(p) => (
                <Textarea
                  {...p}
                  id="set-dq"
                  value={rv.disqualifiedNotice ?? ''}
                  onChange={(e) => setR({ ...rv, disqualifiedNotice: e.target.value })}
                  placeholder="Your exam was disqualified for an integrity violation…"
                />
              )}
            </Field>
            <Button
              className="justify-self-end"
              onClick={() => save.mutate({ key: 'results', body: rv })}
              id="set-results-save"
            >
              Save
            </Button>
          </CardBody>
        </Card>
        <Card>
          <CardHeader
            title="Email delivery"
            description="SMTP is configured through environment variables on the server."
          />
          <CardBody className="grid gap-3">
            <Field label="Send a test email to">
              {(p) => <Input {...p} id="smtp-to" type="email" value={to} onChange={(e) => setTo(e.target.value)} />}
            </Field>
            <Button
              variant="secondary"
              className="justify-self-end"
              disabled={!to}
              loading={smtp.isPending}
              onClick={() => smtp.mutate()}
              id="smtp-test"
            >
              Test SMTP
            </Button>
          </CardBody>
        </Card>
        <AiSettings />
      </div>
    </div>
  )
}

type AuditRow = {
  id: number
  at: string
  actor: string
  actorEmail: string | null
  action: string
  entity: string
  entityId: string | null
  diff: unknown
  ip: string | null
}

type AiCfg = {
  enabled: boolean
  baseUrl: string
  apiKey: string | null
  models: Record<string, string>
  temperature: number
  maxTokens: number
  monthlyTokenBudget: number
  usedThisMonth: number
  tasks: string[]
}
function AiSettings() {
  const q = useQuery({ queryKey: ['settings', 'ai'], queryFn: () => api.get<AiCfg>('/settings/ai') })
  const [f, setF] = useState<(AiCfg & { newKey: string }) | null>(null)
  const v = f ?? (q.data ? { ...q.data, newKey: '' } : null)
  const save = useMutation({
    mutationFn: () =>
      api.put('/settings/ai', {
        enabled: v!.enabled,
        baseUrl: v!.baseUrl,
        models: v!.models,
        temperature: v!.temperature,
        maxTokens: v!.maxTokens,
        monthlyTokenBudget: v!.monthlyTokenBudget,
        ...(v!.newKey ? { apiKey: v!.newKey } : {}),
      }),
    onSuccess: () => (toast.success('AI settings saved'), setF(null), void q.refetch()),
    onError: (e) => toast.error(errMsg(e)),
  })
  const test = useMutation({
    // No client timeout: the server tests 5 AI tasks in sequence (each up to ~120 s); a hanging provider is exactly what
    // this button diagnoses, so the per-task results must arrive rather than a client-side "connection" error.
    mutationFn: () =>
      api.post<Record<string, { ok: boolean; detail: string }>>('/settings/ai/test', {}, { timeoutMs: 0 }),
  })
  if (!v) return <Skeleton className="h-64" />
  const set = (p: Partial<typeof v>) => setF({ ...v, ...p })
  return (
    <Card className="lg:col-span-2">
      <CardHeader
        title="AI provider"
        description="Any OpenAI-compatible endpoint (hosted, router, or local Ollama/vLLM). Calls are made by the server only; the key is encrypted and never shown again."
      />
      <CardBody className="grid gap-3">
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={v.enabled} onChange={(e) => set({ enabled: e.target.checked })} id="ai-enabled" /> Enable
          AI features
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Base URL">
            {(p) => (
              <Input
                {...p}
                id="ai-base"
                value={v.baseUrl}
                onChange={(e) => set({ baseUrl: e.target.value })}
                placeholder="https://api.openai.com/v1 or http://ollama:11434/v1"
              />
            )}
          </Field>
          <Field label="API key" hint={v.apiKey ? `Saved: ${v.apiKey} — leave empty to keep` : 'Not set'}>
            {(p) => (
              <Input
                {...p}
                id="ai-key"
                type="password"
                autoComplete="off"
                value={v.newKey}
                onChange={(e) => set({ newKey: e.target.value })}
              />
            )}
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {v.tasks.map((t) => (
            <Field key={t} label={`Model: ${human(t)}`}>
              {(p) => (
                <Input
                  {...p}
                  id={`ai-model-${t}`}
                  value={v.models[t] ?? ''}
                  onChange={(e) => set({ models: { ...v.models, [t]: e.target.value } })}
                  placeholder={t === 'embedding' ? 'text-embedding-3-small' : 'gpt-4o-mini'}
                />
              )}
            </Field>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Temperature">
            {(p) => (
              <Input
                {...p}
                type="number"
                step={0.1}
                min={0}
                max={2}
                value={v.temperature}
                onChange={(e) => set({ temperature: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="Max tokens per call">
            {(p) => (
              <Input
                {...p}
                type="number"
                min={100}
                value={v.maxTokens}
                onChange={(e) => set({ maxTokens: Number(e.target.value) })}
              />
            )}
          </Field>
          <Field label="Monthly token budget" hint={`Used this month: ${v.usedThisMonth.toLocaleString()}`}>
            {(p) => (
              <Input
                {...p}
                type="number"
                min={0}
                value={v.monthlyTokenBudget}
                onChange={(e) => set({ monthlyTokenBudget: Number(e.target.value) })}
              />
            )}
          </Field>
        </div>
        {test.data ? (
          <ul className="grid gap-1 text-sm">
            {Object.entries(test.data).map(([k, r]) => (
              <li key={k} className="flex gap-2">
                {r.ok ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-danger" />}
                <strong>{human(k)}</strong> <span className="text-muted-foreground">{r.detail}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => test.mutate()} loading={test.isPending} id="ai-test">
            Test connection
          </Button>
          <Button onClick={() => save.mutate()} loading={save.isPending} id="ai-save">
            Save
          </Button>
        </div>
      </CardBody>
    </Card>
  )
}

export function Audit() {
  const [entity, setEntity] = useState('')
  const [before, setBefore] = useState<number | null>(null)
  const qs = new URLSearchParams({ limit: '50', ...(entity && { entity }), ...(before && { before: String(before) }) })
  const q = useQuery({ queryKey: ['audit', qs.toString()], queryFn: () => api.getEnvelope<AuditRow[]>(`/audit?${qs}`) })
  const verify = useMutation({
    mutationFn: () => api.get<{ ok: boolean; checked: number; brokenAt: number | null }>('/audit/verify'),
  })
  return (
    <div>
      <PageHeader
        title="Audit log"
        description="Every staff write and every penalty, hash-chained."
        actions={
          <Button variant="secondary" onClick={() => verify.mutate()} loading={verify.isPending} id="audit-verify">
            <ShieldCheck /> Verify chain
          </Button>
        }
      />
      {verify.data ? (
        <Alert
          className="mb-4"
          tone={verify.data.ok ? 'success' : 'danger'}
          title={
            verify.data.ok
              ? `Chain intact — ${verify.data.checked} entries verified`
              : `Chain broken at entry ${verify.data.brokenAt}`
          }
        />
      ) : null}
      <Card>
        <div className="border-b border-border p-3">
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={entity}
            onChange={(e) => (setBefore(null), setEntity(e.target.value))}
            aria-label="Entity"
            id="audit-entity"
          >
            <option value="">All entities</option>
            {['user', 'invitation', 'question', 'exam', 'session', 'settings', 'program', 'faculty', 'department'].map(
              (x) => (
                <option key={x} value={x}>
                  {human(x)}
                </option>
              ),
            )}
          </Select>
        </div>
        {q.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : q.error ? (
          <div className="p-4">
            <ErrorBox error={q.error} retry={q.refetch} />
          </div>
        ) : (
          <ResponsiveTable
            caption="Audit log"
            empty="No audit entries"
            rows={q.data!.data}
            rowKey={(a) => String(a.id)}
            columns={[
              { key: 'when', header: 'When', className: 'whitespace-nowrap text-xs', cell: (a) => fmtDateTime(a.at) },
              { key: 'actor', header: 'Actor', className: 'text-sm', cell: (a) => a.actor },
              { key: 'action', header: 'Action', cell: (a) => <Badge tone="outline">{a.action}</Badge> },
              {
                key: 'entity',
                header: 'Entity',
                className: 'text-xs text-muted-foreground',
                cell: (a) => `${a.entity} ${a.entityId?.slice(-8) ?? ''}`,
              },
              {
                key: 'details',
                header: 'Details',
                className: 'max-w-sm truncate font-mono text-xs text-muted-foreground',
                cell: (a) => <span title={JSON.stringify(a.diff)}>{JSON.stringify(a.diff)}</span>,
                cardCell: (a) => <span className="break-all font-mono text-xs">{JSON.stringify(a.diff)}</span>,
              },
            ]}
          />
        )}
        {q.data?.meta?.nextBefore ? (
          <div className="border-t border-border p-3 text-right">
            <Button size="sm" variant="secondary" onClick={() => setBefore(q.data!.meta!.nextBefore as number)}>
              Older
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  )
}

function Item({ label, ok, detail }: { label: string; ok: boolean; detail?: string }) {
  return (
    <Card className="flex items-center gap-3 p-4">
      {ok ? <CheckCircle2 className="size-5 text-success" /> : <XCircle className="size-5 text-danger" />}
      <div>
        <p className="font-medium">{label}</p>
        {detail ? <p className="text-xs text-muted-foreground">{detail}</p> : null}
      </div>
    </Card>
  )
}

export function Health() {
  const q = useQuery({
    queryKey: ['health'],
    queryFn: () =>
      api.get<{
        api: boolean
        database: boolean
        valkey: boolean
        worker: { ok: boolean; lastSeen: string | null }
        queues: Record<string, Record<string, number>>
        activeSessions: number
        lastBackup: string | null
        replica: { configured: boolean }
      }>('/system/health'),
    refetchInterval: 10_000,
  })
  if (q.isLoading) return <Skeleton className="h-64" />
  if (q.error) return <ErrorBox error={q.error} retry={q.refetch} />
  const h = q.data!
  return (
    <div>
      <PageHeader title="System health" description="Refreshes every 10 seconds." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" data-testid="health">
        <Item label="API" ok={h.api} />
        <Item label="Database" ok={h.database} />
        <Item label="Valkey" ok={h.valkey} />
        <Item
          label="Worker"
          ok={h.worker.ok}
          detail={h.worker.lastSeen ? `last seen ${fmtDateTime(h.worker.lastSeen)}` : 'not seen'}
        />
        <Item
          label="Replica"
          ok={h.replica.configured}
          detail={h.replica.configured ? 'configured' : 'not configured (phase 3)'}
        />
        <Item
          label="Last backup"
          ok={!!h.lastBackup}
          detail={h.lastBackup ? fmtDateTime(h.lastBackup) : 'none recorded'}
        />
      </div>
      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <Stat label="Active exam sessions" value={h.activeSessions} />
        {Object.entries(h.queues).map(([name, c]) => (
          <Stat
            key={name}
            label={`${name} queue`}
            value={(c.waiting ?? 0) + (c.delayed ?? 0)}
            hint={`${c.active ?? 0} active · ${c.failed ?? 0} failed`}
            tone={(c.failed ?? 0) > 0 ? 'warning' : undefined}
          />
        ))}
      </div>
    </div>
  )
}

/** Design-system gallery (R-008): both styles × both modes are switchable from the top bar. */
export function Gallery() {
  return (
    <div className="grid gap-6">
      <PageHeader
        title="Component gallery"
        description="Switch theme with the toggle and style below."
        actions={
          <>
            <ThemeToggle id="gallery-theme-toggle" />
            <Select
              className="w-full min-w-0 sm:w-auto"
              defaultValue={getThemeStyle()}
              onChange={(e) => setThemeStyle(e.target.value as 'modern' | 'institutional')}
              aria-label="Style"
            >
              <option value="modern">Modern</option>
              <option value="institutional">Institutional</option>
            </Select>
          </>
        }
      />
      <Card>
        <CardBody className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="soft">Soft</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button loading>Loading</Button>
          <Button variant="link">Link</Button>
        </CardBody>
      </Card>
      <Card>
        <CardBody className="flex flex-wrap gap-2">
          {(['neutral', 'primary', 'success', 'warning', 'danger', 'outline'] as const).map((t) => (
            <Badge key={t} tone={t}>
              {t}
            </Badge>
          ))}
          <Spinner />
        </CardBody>
      </Card>
      <div className="grid gap-3 sm:grid-cols-2">
        {(['info', 'success', 'warning', 'danger'] as const).map((t) => (
          <Alert key={t} tone={t} title={`${t} alert`}>
            Supporting text.
          </Alert>
        ))}
      </div>
      <Card>
        <CardBody className="grid gap-3 sm:grid-cols-3">
          <Field label="Input" hint="Hint text">
            {(p) => <Input {...p} placeholder="Placeholder" />}
          </Field>
          <Field label="Select">
            {(p) => (
              <Select {...p}>
                <option>One</option>
              </Select>
            )}
          </Field>
          <Field label="Invalid" error="Something's wrong">
            {(p) => <Input {...p} />}
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox /> Checkbox
          </label>
        </CardBody>
      </Card>
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Tab A</TabsTrigger>
          <TabsTrigger value="b">Tab B</TabsTrigger>
        </TabsList>
        <TabsContent value="a" className="pt-3 text-sm">
          Panel A
        </TabsContent>
        <TabsContent value="b" className="pt-3 text-sm">
          Panel B
        </TabsContent>
      </Tabs>
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Stat" value="1,234" hint="hint" />
        <Stat label="Success" value="98%" tone="success" />
        <Stat label="Danger" value="3" tone="danger" />
      </div>
      <EmptyState title="Empty state">With a short explanation.</EmptyState>
      <Card>
        <Table label="Example table">
          <THead>
            <TR>
              <TH>Column</TH>
              <TH>Column</TH>
            </TR>
          </THead>
          <TBody>
            <TR>
              <TD>Cell</TD>
              <TD>Cell</TD>
            </TR>
          </TBody>
        </Table>
      </Card>
      <Skeleton className="h-10" />
      <Button onClick={() => toast.success('Toast!')}>Show toast</Button>
      <GalleryNavigation />
    </div>
  )
}

const galleryRows = [
  { id: '1', name: 'Rahima Khatun', program: 'Computer Science', score: 91 },
  { id: '2', name: 'Karim Uddin', program: 'Software Engineering', score: 78 },
  { id: '3', name: 'Nusrat Jahan', program: 'Business Administration', score: 64 },
]

/** R-066 additions: Stepper, Breadcrumbs, Progress, ResponsiveTable. Narrow the window to see the table become cards. */
function GalleryNavigation() {
  const steps = [
    { id: 'account', label: 'Account' },
    { id: 'academics', label: 'Academics' },
    { id: 'program', label: 'Program' },
  ]
  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader
          title="Stepper"
          description="One step is current (aria-current). Labels of other steps collapse on phones."
        />
        <CardBody className="grid gap-5">
          {[0, 1, 2, 3].map((c) => (
            <Stepper key={c} steps={steps} current={c} label={`Sign-up progress, step ${c + 1}`} />
          ))}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Breadcrumbs" description="The last item is the current page and never a link." />
        <CardBody>
          <Breadcrumbs
            items={[
              { label: 'Exams', href: '/exams' },
              { label: 'Spring 2026 admission test', href: '/exams' },
              { label: 'Edit' },
            ]}
            renderLink={(item, cls) => (
              <Link to={item.href ?? '/'} className={cls}>
                {item.label}
              </Link>
            )}
          />
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Progress" description="Determinate; clamped to 0-100; no animation under reduced motion." />
        <CardBody className="grid gap-4">
          {[0, 35, 100].map((v) => (
            <div key={v} className="grid gap-1">
              <p className="text-xs text-muted-foreground tabular-nums">{v}%</p>
              <Progress value={v} label={`Example progress ${v}%`} />
            </div>
          ))}
        </CardBody>
      </Card>
      <Card>
        <CardHeader
          title="Responsive table"
          description="Table from the sm breakpoint up (sticky first column), card list below."
        />
        <CardBody>
          <ResponsiveTable
            caption="Example results"
            rows={galleryRows}
            rowKey={(r) => r.id}
            columns={[
              { key: 'name', header: 'Candidate', cell: (r) => r.name },
              { key: 'program', header: 'Program', cell: (r) => r.program },
              {
                key: 'score',
                header: 'Score',
                cell: (r) => <Badge tone={r.score >= 70 ? 'success' : 'warning'}>{r.score}</Badge>,
              },
            ]}
          />
        </CardBody>
      </Card>
    </div>
  )
}
