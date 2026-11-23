import { useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ImagePlus, Lightbulb, MessageSquareText, Sparkles } from 'lucide-react'
import { DIFFICULTIES, SECTION_CODES, SECTION_NAMES } from '@diu/domain'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
  PageHeader,
  Select,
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
import { useAuth, useCan } from '../lib/auth'
import { fmtDateTime, human } from '../lib/format'
import { errMsg, useSelectedExam } from '../app/common'
import { useOrgTree } from './Questions'

/** OpenAI calls on the server: 60 s × 1 retry (D-26). The client default (30 s) would cut them off. */
const AI_TIMEOUT_MS = 150_000
// Generate = a chat call, then an embedding for the duplicate check: two LLM calls back to back.
const AI_GENERATE_TIMEOUT_MS = 2 * AI_TIMEOUT_MS

// P3 AI + proctoring UI (§14, §12.6). Everything degrades to a short notice when AI/storage isn't configured.

export function AiGenerateDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const user = useAuth((s) => s.user)
  const tree = useOrgTree()
  const depts = (tree.data ?? []).flatMap((f) => f.departments)
  const [f, setF] = useState({
    sectionCode: 'MATH',
    difficulty: 'medium',
    topic: '',
    count: 3,
    departmentId: user?.scopes.find((s) => s.departmentId)?.departmentId ?? '',
  })
  const [out, setOut] = useState<{
    created: string[]
    duplicates: Array<{ id: string; similarTo: string; similarity: number }>
  } | null>(null)
  const m = useMutation({
    mutationFn: () =>
      api.post<NonNullable<typeof out>>('/ai/questions/generate', f, { timeoutMs: AI_GENERATE_TIMEOUT_MS }),
    onSuccess: (r) => (setOut(r), void qc.invalidateQueries({ queryKey: ['questions'] })),
    onError: (e) => toast.error(errMsg(e)),
  })
  return (
    <Dialog open={open} onOpenChange={(o) => (onOpenChange(o), !o && setOut(null))}>
      <DialogContent
        title="Generate questions with AI"
        description="Drafts are saved for you to check and submit — the normal review workflow applies."
      >
        {out ? (
          <div className="grid gap-3">
            <Alert tone="success" title={`${out.created.length} draft(s) created`}>
              {out.duplicates.length
                ? `${out.duplicates.length} look like duplicates of existing questions (similarity ≥ 0.92) — review them first.`
                : 'No duplicates found.'}
            </Alert>
            <ul className="grid gap-1 text-sm">
              {out.created.map((id) => (
                <li key={id}>
                  <Link className="text-primary hover:underline" to={`/questions/${id}`}>
                    Open draft {id.slice(-6)}
                  </Link>
                  {out.duplicates.some((d) => d.id === id) ? (
                    <Badge tone="warning" className="ml-2">
                      possible duplicate
                    </Badge>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Section">
                {(p) => (
                  <Select {...p} value={f.sectionCode} onChange={(e) => setF({ ...f, sectionCode: e.target.value })}>
                    {SECTION_CODES.map((s) => (
                      <option key={s} value={s}>
                        {SECTION_NAMES[s]}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Difficulty">
                {(p) => (
                  <Select {...p} value={f.difficulty} onChange={(e) => setF({ ...f, difficulty: e.target.value })}>
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>
                        {human(d)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <Field label="Topic" hint="e.g. percentages, number series, spreadsheets, tenses">
              {(p) => (
                <Input
                  {...p}
                  id="ai-topic"
                  required
                  minLength={2}
                  value={f.topic}
                  onChange={(e) => setF({ ...f, topic: e.target.value })}
                />
              )}
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="How many (1–10)">
                {(p) => (
                  <Input
                    {...p}
                    type="number"
                    min={1}
                    max={10}
                    value={f.count}
                    onChange={(e) => setF({ ...f, count: Number(e.target.value) })}
                  />
                )}
              </Field>
              <Field label="Department">
                {(p) => (
                  <Select
                    {...p}
                    value={f.departmentId}
                    required
                    onChange={(e) => setF({ ...f, departmentId: e.target.value })}
                  >
                    <option value="">Choose…</option>
                    {depts.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.code} — {d.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <Button type="submit" loading={m.isPending} id="ai-generate">
              <Sparkles /> Generate
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Quality check + similar questions on the question detail page. */
export function AiAssist({ id }: { id: string }) {
  const can = useCan()
  const similar = useQuery({
    queryKey: ['similar', id],
    queryFn: () =>
      api.get<Array<{ id: string; stem: string; similarity: number; duplicate: boolean }>>(`/questions/${id}/similar`),
    retry: false,
  })
  const improve = useMutation({
    mutationFn: () =>
      api.post<{ issues: string[]; verdict: string; suggestion?: { stem?: string; options?: string[] } }>(
        `/ai/questions/${id}/improve`,
        {},
        { timeoutMs: AI_TIMEOUT_MS },
      ),
    onError: (e) => toast.error(errMsg(e)),
  })
  return (
    <Card>
      <CardHeader
        title="AI assist"
        action={
          can('question.ai') ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => improve.mutate()}
              loading={improve.isPending}
              id="ai-improve"
            >
              <Sparkles /> Check quality
            </Button>
          ) : null
        }
      />
      <CardBody className="grid gap-3 text-sm">
        {improve.data ? (
          <div className="grid gap-2 rounded-md bg-surface-sunken p-3">
            <p>
              <Badge tone={improve.data.verdict === 'good' ? 'success' : 'warning'}>
                {human(improve.data.verdict)}
              </Badge>
            </p>
            {improve.data.issues.length ? (
              <ul className="list-disc pl-5">
                {improve.data.issues.map((i) => (
                  <li key={i}>{i}</li>
                ))}
              </ul>
            ) : null}
            {improve.data.suggestion?.stem ? (
              <p className="text-muted-foreground">
                <strong className="text-foreground">Suggested stem:</strong> {improve.data.suggestion.stem}
              </p>
            ) : null}
            {improve.data.suggestion?.options ? (
              <ol className="list-[upper-alpha] pl-5 text-muted-foreground">
                {improve.data.suggestion.options.map((o) => (
                  <li key={o}>{o}</li>
                ))}
              </ol>
            ) : null}
          </div>
        ) : null}
        {(similar.data ?? []).length ? (
          <div>
            <p className="mb-1 font-medium">Similar questions</p>
            <ul className="grid gap-1">
              {similar.data!.map((s) => (
                <li key={s.id} className="flex items-center justify-between gap-2">
                  <Link to={`/questions/${s.id}`} className="truncate hover:text-primary">
                    {s.stem}
                  </Link>
                  <Badge tone={s.duplicate ? 'danger' : 'neutral'}>{Math.round(s.similarity * 100)}%</Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-muted-foreground">
            {similar.isError
              ? 'Similarity search needs an embedding model (Settings → AI).'
              : 'No similar questions found.'}
          </p>
        )}
      </CardBody>
    </Card>
  )
}

/** Question image upload (presigned PUT to object storage, ≤ 1 MB). */
export function ImageUpload({
  imageKey,
  imageUrl,
  onChange,
}: {
  imageKey: string | null
  imageUrl: string | null
  onChange: (key: string | null, url: string | null) => void
}) {
  return (
    <div className="grid gap-2">
      <span className="text-sm font-medium">Image (optional)</span>
      {imageUrl ? (
        <img
          src={imageUrl}
          alt="Question figure"
          className="max-h-48 justify-self-start rounded-md border border-border"
        />
      ) : null}
      <div className="flex gap-2">
        <label
          className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-border-strong px-3 py-2 text-sm hover:bg-muted"
          htmlFor="qe-image"
        >
          <ImagePlus className="size-4" /> {imageKey ? 'Replace image' : 'Add image'}
        </label>
        <input
          id="qe-image"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="sr-only"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (!file) return
            if (file.size > 1024 * 1024) return toast.error('Images must be 1 MB or smaller')
            try {
              const pre = await api.post<{ key: string; url: string }>('/questions/uploads/presign', {
                contentType: file.type,
                size: file.size,
              })
              const r = await fetch(pre.url, { method: 'PUT', body: file, headers: { 'content-type': file.type } })
              if (!r.ok) throw new Error('Upload failed')
              onChange(pre.key, URL.createObjectURL(file))
            } catch (err) {
              toast.error(errMsg(err))
            }
          }}
        />
        {imageKey ? (
          <Button variant="ghost" size="sm" onClick={() => onChange(null, null)}>
            Remove
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export function InsightsCard({ examId }: { examId: string }) {
  const m = useMutation({
    mutationFn: (refresh: boolean) =>
      api.post<{ insights: string[]; generatedAt: string }>(
        '/ai/insights',
        { exam: examId, refresh },
        { timeoutMs: AI_TIMEOUT_MS },
      ),
    onError: (e) => toast.error(errMsg(e)),
  })
  return (
    <Card>
      <CardHeader
        title="AI insights"
        description="Generated from aggregate statistics only — no candidate data is sent."
        action={
          <Button
            size="sm"
            variant="secondary"
            onClick={() => m.mutate(!!m.data)}
            loading={m.isPending}
            id="ai-insights"
          >
            <Lightbulb /> {m.data ? 'Refresh' : 'Generate'}
          </Button>
        }
      />
      <CardBody>
        {m.data ? (
          <ul className="grid list-disc gap-1 pl-5 text-sm" data-testid="insights">
            {m.data.insights.map((i) => (
              <li key={i}>{i}</li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Ask the model for 3–5 plain-language takeaways for this exam.</p>
        )}
      </CardBody>
    </Card>
  )
}

export function Recommendations() {
  const q = useQuery({
    queryKey: ['ai-recs'],
    queryFn: () => api.get<Array<{ kind: string; text: string; questionId?: string }>>('/ai/recommendations'),
  })
  if (!q.data?.length) return null
  return (
    <Card>
      <CardHeader
        title="Question bank recommendations"
        description="Gaps against the next exam and weak items from the last one."
      />
      <CardBody>
        <ul className="grid gap-2 text-sm" data-testid="recommendations">
          {q.data.slice(0, 8).map((r, i) => (
            <li key={i} className="flex items-start gap-2">
              <Badge tone={r.kind === 'bank_gap' ? 'warning' : 'neutral'}>{human(r.kind)}</Badge>
              {r.questionId ? (
                <Link to={`/questions/${r.questionId}`} className="hover:text-primary">
                  {r.text}
                </Link>
              ) : (
                <span>{r.text}</span>
              )}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  )
}

type AskResult = {
  sql: string
  explanation: string
  chart: { type: 'bar' | 'line' | 'none'; x?: string; y?: string }
  columns: string[]
  rows: Array<Record<string, unknown>>
}

/** AI-06 — "Ask the data". The SQL is always shown. */
export function AskData() {
  const { examId, picker } = useSelectedExam()
  const [question, setQuestion] = useState('')
  const m = useMutation({
    mutationFn: () =>
      api.post<AskResult>('/ai/ask', { question, ...(examId ? { exam: examId } : {}) }, { timeoutMs: AI_TIMEOUT_MS }),
    onError: (e) => toast.error(errMsg(e)),
  })
  const r = m.data
  const tip = {
    contentStyle: {
      background: 'var(--surface-raised)',
      border: '1px solid var(--border)',
      borderRadius: 8,
      color: 'var(--foreground)',
    },
  }
  const axis = { tick: { fontSize: 11, fill: 'var(--muted-foreground)' } }
  return (
    <div>
      <PageHeader
        title="Ask the data"
        description="Questions in plain English → one read-only query over anonymised analytics views."
        actions={picker}
      />
      <Card>
        <CardBody>
          <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
            <Textarea
              id="ask-question"
              data-testid="ask-question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g. Average percentage by program, highest first"
              className="min-h-16"
            />
            <div className="flex flex-wrap gap-2">
              {[
                'Average percentage by program',
                'How many candidates were eligible per faculty?',
                'Weakest section on average',
                'Sessions by risk level',
              ].map((s) => (
                <button
                  key={s}
                  type="button"
                  className="rounded-full bg-muted px-3 py-1 text-xs hover:text-foreground"
                  onClick={() => setQuestion(s)}
                >
                  {s}
                </button>
              ))}
            </div>
            <Button
              type="submit"
              className="justify-self-end"
              disabled={question.trim().length < 5}
              loading={m.isPending}
              id="ask-run"
            >
              <MessageSquareText /> Ask
            </Button>
          </form>
        </CardBody>
      </Card>
      {r ? (
        <div className="mt-6 grid gap-4">
          {r.explanation ? <Alert tone="info">{r.explanation}</Alert> : null}
          <pre className="overflow-x-auto rounded-md bg-surface-sunken p-3 font-mono text-xs" data-testid="ask-sql">
            {r.sql}
          </pre>
          {r.chart.type !== 'none' && r.chart.x && r.chart.y && r.rows.length ? (
            <Card>
              <CardBody className="h-72">
                <ResponsiveContainer>
                  {r.chart.type === 'line' ? (
                    <LineChart data={r.rows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey={r.chart.x} {...axis} />
                      <YAxis {...axis} />
                      <Tooltip {...tip} />
                      <Line dataKey={r.chart.y} stroke="var(--primary)" strokeWidth={2} dot={false} />
                    </LineChart>
                  ) : (
                    <BarChart data={r.rows}>
                      <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                      <XAxis dataKey={r.chart.x} {...axis} />
                      <YAxis {...axis} />
                      <Tooltip {...tip} />
                      <Bar dataKey={r.chart.y} fill="var(--primary)" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  )}
                </ResponsiveContainer>
              </CardBody>
            </Card>
          ) : null}
          <Card>
            {r.rows.length === 0 ? (
              <div className="p-6">
                <EmptyState title="No rows" />
              </div>
            ) : (
              <Table label="Query result">
                <THead>
                  <TR>
                    {r.columns.map((c) => (
                      <TH key={c}>{c}</TH>
                    ))}
                  </TR>
                </THead>
                <TBody>
                  {r.rows.slice(0, 200).map((row, i) => (
                    <TR key={i}>
                      {r.columns.map((c) => (
                        <TD key={c} className="tabular-nums">
                          {typeof row[c] === 'object' ? JSON.stringify(row[c]) : String(row[c] ?? '')}
                        </TD>
                      ))}
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  )
}

/** AI-07 + webcam snapshot grid on the integrity review page. */
export function IntegrityExtras({
  sessionId,
  initial,
  snapshots,
}: {
  sessionId: string
  initial: { summary: string; suggestedDecision: string } | null
  snapshots: Array<{ takenAt: string; flags: string[]; url: string | null }>
}) {
  const m = useMutation({
    mutationFn: () =>
      api.post<{ summary: string; suggestedDecision: string }>(
        `/ai/integrity/${sessionId}/explain`,
        {},
        { timeoutMs: AI_TIMEOUT_MS },
      ),
    onError: (e) => toast.error(errMsg(e)),
  })
  const ex = m.data ?? initial
  return (
    <>
      <Card>
        <CardHeader
          title="AI explanation"
          description="Advisory only — a human decides."
          action={
            <Button size="sm" variant="secondary" onClick={() => m.mutate()} loading={m.isPending} id="ai-explain">
              <Sparkles /> {ex ? 'Regenerate' : 'Explain'}
            </Button>
          }
        />
        <CardBody className="text-sm">
          {ex ? (
            <div className="grid gap-2" data-testid="ai-explanation">
              <p>{ex.summary}</p>
              <p>
                Suggested:{' '}
                <Badge
                  tone={
                    ex.suggestedDecision === 'cleared'
                      ? 'success'
                      : ex.suggestedDecision === 'disqualified'
                        ? 'danger'
                        : 'warning'
                  }
                >
                  {human(ex.suggestedDecision)}
                </Badge>
              </p>
            </div>
          ) : (
            <p className="text-muted-foreground">Summarise the timeline and counts in plain language.</p>
          )}
        </CardBody>
      </Card>
      {snapshots.length ? (
        <Card>
          <CardHeader
            title="Webcam snapshots"
            description={`${snapshots.length} snapshot(s); flagged ones are outlined. Viewing is audited.`}
          />
          <CardBody className="grid grid-cols-3 gap-2 sm:grid-cols-4" data-testid="snapshots">
            {snapshots.map((s) => (
              <figure
                key={s.takenAt}
                className={
                  s.flags.length
                    ? 'overflow-hidden rounded-md border-2 border-danger'
                    : 'overflow-hidden rounded-md border border-border'
                }
              >
                {s.url ? (
                  <img
                    src={s.url}
                    alt={`Snapshot ${fmtDateTime(s.takenAt)}`}
                    className="aspect-[4/3] w-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="aspect-[4/3] bg-muted" />
                )}
                <figcaption className="p-1 text-[10px] text-muted-foreground">
                  {new Date(s.takenAt).toLocaleTimeString()} {s.flags.map(human).join(', ')}
                </figcaption>
              </figure>
            ))}
          </CardBody>
        </Card>
      ) : null}
    </>
  )
}
