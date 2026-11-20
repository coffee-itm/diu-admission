import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, CornerUpLeft, Copy, FileUp, Plus, Send, Trash2, X, Archive, Sparkles } from 'lucide-react'
import { DIFFICULTIES, QUESTION_STATUSES, SECTION_CODES, SECTION_NAMES } from '@diu/domain'
import type { ImportReport, StaffQuestion } from '@diu/schemas'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  Dialog,
  DialogContent,
  EmptyState,
  Field,
  Input,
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
import { useAuth, useCan } from '../lib/auth'
import { ago, fmtDateTime, human } from '../lib/format'
import { ErrorBox, errMsg, StatusBadge } from '../app/common'
import { AiAssist, AiGenerateDialog, ImageUpload } from './ai'

type Detail = StaffQuestion & {
  reviews: Array<{
    id: string
    stage: string
    decision: string
    fromStatus: string
    toStatus: string
    comment: string
    createdAt: string
    reviewer: string
  }>
  comments: Array<{ id: string; body: string; resolved: boolean; createdAt: string; author: string }>
  can: { edit: boolean; submit: boolean; review: boolean; newVersion: boolean; retire: boolean }
}
type Tree = Array<{
  id: string
  code: string
  name: string
  departments: Array<{ id: string; code: string; name: string }>
}>

export function useOrgTree() {
  return useQuery({ queryKey: ['org-tree'], queryFn: () => api.get<Tree>('/org/tree'), staleTime: 300_000 })
}

export function QuestionList() {
  const can = useCan()
  const [f, setF] = useState({ status: '', section: '', difficulty: '', q: '', mine: false })
  const [cursor, setCursor] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [aiOpen, setAiOpen] = useState(false)
  const qs = new URLSearchParams({
    limit: '25',
    ...(f.status && { status: f.status }),
    ...(f.section && { section: f.section }),
    ...(f.difficulty && { difficulty: f.difficulty }),
    ...(f.q && { q: f.q }),
    ...(f.mine && { mine: 'true' }),
    ...(cursor && { cursor }),
  })
  const list = useQuery({
    queryKey: ['questions', qs.toString()],
    queryFn: () => api.getEnvelope<StaffQuestion[]>(`/questions?${qs}`),
  })
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => (
    setCursor(null),
    setF({ ...f, [k]: e.target.value })
  )
  return (
    <div>
      <PageHeader
        title="Questions"
        description={list.data ? `${list.data.meta?.total ?? 0} questions in your scope` : undefined}
        actions={
          can('question.write') ? (
            <>
              <Button variant="secondary" onClick={() => setAiOpen(true)} id="open-ai-generate">
                <Sparkles /> Generate with AI
              </Button>
              <Button
                variant="secondary"
                onClick={() => setImportOpen(true)}
                id="open-import"
                data-testid="open-import"
              >
                <FileUp /> Import CSV
              </Button>
              <Button asChild>
                <Link to="/questions/new" id="new-question" data-testid="new-question">
                  <Plus /> New question
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <Input
            placeholder="Search stem…"
            className="w-full sm:w-64"
            value={f.q}
            onChange={set('q')}
            id="q-search"
            aria-label="Search"
          />
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={f.status}
            onChange={set('status')}
            aria-label="Status"
            id="q-status"
          >
            <option value="">All statuses</option>
            {QUESTION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {human(s)}
              </option>
            ))}
          </Select>
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={f.section}
            onChange={set('section')}
            aria-label="Section"
            id="q-section"
          >
            <option value="">All sections</option>
            {SECTION_CODES.map((s) => (
              <option key={s} value={s}>
                {SECTION_NAMES[s]}
              </option>
            ))}
          </Select>
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={f.difficulty}
            onChange={set('difficulty')}
            aria-label="Difficulty"
            id="q-difficulty"
          >
            <option value="">Any difficulty</option>
            {DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {human(d)}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 px-2 text-sm">
            <Checkbox
              checked={f.mine}
              onChange={(e) => (setCursor(null), setF({ ...f, mine: e.target.checked }))}
              id="q-mine"
            />{' '}
            Mine only
          </label>
        </div>
        {list.isLoading ? (
          <div className="grid gap-2 p-4">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-10" />
            ))}
          </div>
        ) : list.error ? (
          <div className="p-4">
            <ErrorBox error={list.error} retry={list.refetch} />
          </div>
        ) : list.data!.data.length === 0 ? (
          <div className="p-6">
            <EmptyState title="No questions match">Try other filters, or write a new question.</EmptyState>
          </div>
        ) : (
          <ResponsiveTable
            caption="Questions"
            rows={list.data!.data}
            rowKey={(q) => q.id}
            columns={[
              {
                key: 'question',
                header: 'Question',
                className: 'max-w-md',
                cell: (q) => (
                  <>
                    <Link
                      to={`/questions/${q.id}`}
                      className="line-clamp-2 font-medium hover:text-primary"
                      data-testid="q-row"
                    >
                      {q.stem}
                    </Link>
                    {q.version > 1 ? <span className="text-xs text-muted-foreground"> v{q.version}</span> : null}
                  </>
                ),
                cardCell: (q) => (
                  <>
                    <Link
                      to={`/questions/${q.id}`}
                      className="inline-flex min-h-11 items-center font-medium hover:text-primary"
                    >
                      <span className="line-clamp-2">{q.stem}</span>
                    </Link>
                    {q.version > 1 ? <span className="text-xs text-muted-foreground"> v{q.version}</span> : null}
                  </>
                ),
              },
              { key: 'section', header: 'Section', className: 'whitespace-nowrap', cell: (q) => q.sectionCode },
              { key: 'difficulty', header: 'Difficulty', cell: (q) => human(q.difficulty) },
              { key: 'status', header: 'Status', cell: (q) => <StatusBadge value={q.status} /> },
              {
                key: 'author',
                header: 'Author',
                className: 'whitespace-nowrap text-muted-foreground',
                cell: (q) => q.authorName,
              },
              {
                key: 'updated',
                header: 'Updated',
                className: 'whitespace-nowrap text-muted-foreground',
                cell: (q) => ago(q.updatedAt),
              },
            ]}
          />
        )}
        {list.data?.meta?.nextCursor ? (
          <div className="border-t border-border p-3 text-right">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setCursor(list.data!.meta!.nextCursor as string)}
              id="q-next"
            >
              Next page
            </Button>
          </div>
        ) : null}
      </Card>
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} />
      <AiGenerateDialog open={aiOpen} onOpenChange={setAiOpen} />
    </div>
  )
}

function ImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const qc = useQueryClient()
  const [csv, setCsv] = useState('')
  const [report, setReport] = useState<ImportReport | null>(null)
  const [busy, setBusy] = useState(false)
  const run = async (dryRun: boolean) => {
    setBusy(true)
    try {
      const r = await api.request<ImportReport>('POST', `/questions/import?dryRun=${dryRun}`, csv, {
        headers: { 'content-type': 'text/csv' },
        timeoutMs: 120_000,
      })
      setReport(r.data)
      if (!dryRun) {
        toast.success(`${r.data.imported} questions imported as drafts`)
        void qc.invalidateQueries({ queryKey: ['questions'] })
      }
    } catch (e) {
      toast.error(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={(o) => (onOpenChange(o), !o && setReport(null))}>
      <DialogContent
        title="Import questions from CSV"
        description="Max 5 MB / 2,000 rows. Imported as drafts. Columns: section, department, difficulty, stem, option_a…option_d, correct (a–d), explanation, tags (;-separated)."
        className="max-w-2xl"
      >
        <input
          type="file"
          accept=".csv,text/csv"
          id="import-file"
          className="text-sm"
          onChange={async (e) => {
            const file = e.target.files?.[0]
            if (file) {
              if (file.size > 5 * 1024 * 1024) return toast.error('File is larger than 5 MB')
              setCsv(await file.text())
              setReport(null)
            }
          }}
        />
        <Textarea
          value={csv}
          onChange={(e) => (setCsv(e.target.value), setReport(null))}
          className="min-h-32 font-mono text-xs"
          placeholder="…or paste CSV here"
          id="import-text"
        />
        {report ? (
          <Alert
            tone={report.errors.length ? 'warning' : 'success'}
            title={`${report.valid} of ${report.total} rows valid${report.dryRun ? ' (dry run)' : `, ${report.imported} imported`}`}
          >
            {report.errors.length ? (
              <ul className="mt-1 max-h-40 overflow-auto text-xs">
                {report.errors.map((e) => (
                  <li key={e.row}>
                    Row {e.row}: {e.message}
                  </li>
                ))}
              </ul>
            ) : null}
          </Alert>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => run(true)} disabled={!csv} loading={busy} id="import-dry">
            Check (dry run)
          </Button>
          <Button
            onClick={() => run(false)}
            disabled={!report || report.valid === 0 || !report.dryRun}
            loading={busy}
            id="import-run"
          >
            Import {report?.valid ?? ''} rows
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function QuestionEditor() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const user = useAuth((s) => s.user)
  const tree = useOrgTree()
  const existing = useQuery({
    queryKey: ['question', id],
    queryFn: () => api.get<Detail>(`/questions/${id}`),
    enabled: !!id,
  })
  const myDept = user?.scopes.find((s) => s.departmentId)?.departmentId ?? ''
  const [form, setForm] = useState<{
    sectionCode: string
    departmentId: string
    stem: string
    options: string[]
    correctIndex: number
    difficulty: string
    explanation: string
    tags: string
    imageKey: string | null
    imageUrl: string | null
  } | null>(null)
  const q = existing.data
  const value =
    form ??
    (q
      ? {
          sectionCode: q.sectionCode,
          departmentId: q.departmentId,
          stem: q.stem,
          options: q.options.map((o) => o.text),
          correctIndex: Math.max(
            0,
            q.options.findIndex((o) => o.isCorrect),
          ),
          difficulty: q.difficulty,
          explanation: q.explanation,
          tags: q.tags.join(', '),
          imageKey: q.imageKey,
          imageUrl: q.imageUrl,
        }
      : {
          sectionCode: 'MATH',
          departmentId: myDept,
          stem: '',
          options: ['', '', '', ''],
          correctIndex: 0,
          difficulty: 'medium',
          explanation: '',
          tags: '',
          imageKey: null,
          imageUrl: null,
        })
  const set = (patch: Partial<typeof value>) => setForm({ ...value, ...patch })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const save = useMutation({
    mutationFn: async (submit: boolean) => {
      const { imageUrl: _u, ...rest } = value
      void _u
      const body = {
        ...rest,
        options: value.options.map((text) => ({ text })),
        tags: value.tags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      }
      const saved = id
        ? await api.patch<StaffQuestion>(`/questions/${id}`, {
            sectionCode: body.sectionCode,
            stem: body.stem,
            options: body.options,
            correctIndex: body.correctIndex,
            difficulty: body.difficulty,
            explanation: body.explanation,
            tags: body.tags,
            imageKey: body.imageKey,
          })
        : await api.post<StaffQuestion>('/questions', body)
      if (submit) await api.post(`/questions/${saved.id}/submit`)
      return saved
    },
    onSuccess: (saved, submit) => {
      toast.success(submit ? 'Submitted for review' : 'Saved')
      void qc.invalidateQueries({ queryKey: ['questions'] })
      void qc.invalidateQueries({ queryKey: ['question', saved.id] })
      navigate(`/questions/${saved.id}`)
    },
    onError: (e) => {
      const fe = (e as { fieldErrors?: Record<string, string> }).fieldErrors ?? {}
      setErrors(fe)
      toast.error(errMsg(e))
    },
  })
  if (id && existing.isLoading) return <Skeleton className="h-96" />
  const depts = (tree.data ?? []).flatMap((f) => f.departments.map((d) => ({ ...d, faculty: f.name })))
  return (
    <div>
      <PageHeader title={id ? 'Edit question' : 'New question'} breadcrumb={<Link to="/questions">Questions</Link>} />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardBody className="grid gap-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Section">
                {(p) => (
                  <Select
                    {...p}
                    id="qe-section"
                    value={value.sectionCode}
                    onChange={(e) => set({ sectionCode: e.target.value })}
                  >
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
                  <Select
                    {...p}
                    id="qe-difficulty"
                    value={value.difficulty}
                    onChange={(e) => set({ difficulty: e.target.value })}
                  >
                    {DIFFICULTIES.map((d) => (
                      <option key={d} value={d}>
                        {human(d)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Department" error={errors.departmentId}>
                {(p) => (
                  <Select
                    {...p}
                    id="qe-department"
                    value={value.departmentId}
                    disabled={!!id}
                    onChange={(e) => set({ departmentId: e.target.value })}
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
            <Field
              label="Question stem"
              hint="5–2000 characters. Supports **bold**, *italic*, `code` and line breaks."
              error={errors.stem}
            >
              {(p) => (
                <Textarea
                  {...p}
                  id="qe-stem"
                  data-testid="qe-stem"
                  value={value.stem}
                  onChange={(e) => set({ stem: e.target.value })}
                />
              )}
            </Field>
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Options — select the correct one</legend>
              {value.options.map((o, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="correct"
                    checked={value.correctIndex === i}
                    onChange={() => set({ correctIndex: i })}
                    aria-label={`Option ${'ABCD'[i]} is correct`}
                    id={`qe-correct-${i}`}
                    className="size-4 accent-[var(--primary)]"
                  />
                  <span className="w-5 text-sm font-semibold text-muted-foreground">{'ABCD'[i]}</span>
                  <Input
                    value={o}
                    id={`qe-option-${i}`}
                    data-testid={`qe-option-${i}`}
                    onChange={(e) => set({ options: value.options.map((x, j) => (j === i ? e.target.value : x)) })}
                    aria-label={`Option ${'ABCD'[i]}`}
                  />
                </div>
              ))}
              {errors.options ? <p className="text-xs text-danger">{errors.options}</p> : null}
            </fieldset>
            <ImageUpload
              imageKey={value.imageKey}
              imageUrl={value.imageUrl}
              onChange={(imageKey, imageUrl) => set({ imageKey, imageUrl })}
            />
            <Field label="Explanation (staff only)">
              {(p) => (
                <Textarea
                  {...p}
                  id="qe-explanation"
                  className="min-h-16"
                  value={value.explanation}
                  onChange={(e) => set({ explanation: e.target.value })}
                />
              )}
            </Field>
            <Field label="Tags" hint="Comma-separated">
              {(p) => <Input {...p} id="qe-tags" value={value.tags} onChange={(e) => set({ tags: e.target.value })} />}
            </Field>
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                onClick={() => save.mutate(false)}
                loading={save.isPending}
                id="qe-save"
                data-testid="qe-save"
              >
                Save draft
              </Button>
              <Button onClick={() => save.mutate(true)} loading={save.isPending} id="qe-submit" data-testid="qe-submit">
                <Send /> Save & submit
              </Button>
            </div>
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Candidate preview" description="Exactly how it appears on the exam screen" />
          <CardBody>
            <p className="mb-4 whitespace-pre-wrap text-lg leading-relaxed">
              {value.stem || <span className="text-muted-foreground">Your question…</span>}
            </p>
            <div className="grid gap-2">
              {value.options.map((o, i) => (
                <div
                  key={i}
                  className="flex min-h-12 items-center gap-3 rounded-md border border-border-strong px-3 py-2"
                >
                  <span className="grid size-7 place-items-center rounded-full border border-border-strong text-xs font-semibold">
                    {'ABCD'[i]}
                  </span>
                  <span className="text-sm">{o || <span className="text-muted-foreground">Option</span>}</span>
                </div>
              ))}
            </div>
          </CardBody>
        </Card>
      </div>
    </div>
  )
}

export function QuestionDetail() {
  const { id = '' } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['question', id], queryFn: () => api.get<Detail>(`/questions/${id}`) })
  const [comment, setComment] = useState('')
  const [reviewNote, setReviewNote] = useState('')
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['question', id] })
    void qc.invalidateQueries({ queryKey: ['questions'] })
    void qc.invalidateQueries({ queryKey: ['review-queue'] })
  }
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api.post<{ id?: string }>(`/questions/${id}/${path}`, body),
    onSuccess: (r, v) => {
      toast.success('Done')
      setReviewNote('')
      refresh()
      if (v.path === 'new-version' && r?.id) navigate(`/questions/${r.id}/edit`)
    },
    onError: (e) => toast.error(errMsg(e)),
  })
  const del = useMutation({
    mutationFn: () => api.del(`/questions/${id}`),
    onSuccess: () => (toast.success('Deleted'), refresh(), navigate('/questions')),
    onError: (e) => toast.error(errMsg(e)),
  })
  if (q.isLoading) return <Skeleton className="h-96" />
  if (q.error) return <ErrorBox error={q.error} retry={q.refetch} />
  const d = q.data!
  return (
    <div>
      <PageHeader
        breadcrumb={<Link to="/questions">Questions</Link>}
        title={
          <span className="flex flex-wrap items-center gap-2">
            Question <StatusBadge value={d.status} />
            {d.version > 1 ? <Badge tone="outline">v{d.version}</Badge> : null}
          </span>
        }
        description={`${SECTION_NAMES[d.sectionCode as keyof typeof SECTION_NAMES] ?? d.sectionCode} · ${human(d.difficulty)} · ${d.departmentName} · by ${d.authorName}`}
        actions={
          <>
            {d.can.edit ? (
              <Button asChild variant="secondary">
                <Link to={`/questions/${id}/edit`} id="qd-edit">
                  Edit
                </Link>
              </Button>
            ) : null}
            {d.can.submit ? (
              <Button
                onClick={() => act.mutate({ path: 'submit' })}
                loading={act.isPending}
                id="qd-submit"
                data-testid="qd-submit"
              >
                <Send /> Submit for review
              </Button>
            ) : null}
            {d.can.newVersion ? (
              <Button variant="secondary" onClick={() => act.mutate({ path: 'new-version' })} id="qd-version">
                <Copy /> New version
              </Button>
            ) : null}
            {d.can.retire ? (
              <Button variant="ghost" onClick={() => act.mutate({ path: 'retire' })} id="qd-retire">
                <Archive /> Retire
              </Button>
            ) : null}
            {d.can.edit && d.servedCount === 0 ? (
              <Button
                variant="ghost"
                onClick={() => confirm('Delete this question?') && del.mutate()}
                id="qd-delete"
                aria-label="Delete"
              >
                <Trash2 />
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="grid gap-6">
          <Card>
            <CardBody>
              <p className="mb-4 whitespace-pre-wrap text-lg leading-relaxed" data-testid="qd-stem">
                {d.stem}
              </p>
              {d.imageUrl ? (
                <img src={d.imageUrl} alt="Question figure" className="mb-4 max-h-72 rounded-md border border-border" />
              ) : null}
              <div className="grid gap-2">
                {d.options.map((o) => (
                  <div
                    key={o.id}
                    className={
                      o.isCorrect
                        ? 'flex items-center gap-3 rounded-md border border-success bg-success-soft px-3 py-2'
                        : 'flex items-center gap-3 rounded-md border border-border px-3 py-2'
                    }
                  >
                    <span className="grid size-7 place-items-center rounded-full border border-border-strong text-xs font-semibold">
                      {o.label.toUpperCase()}
                    </span>
                    <span className="flex-1 text-sm">{o.text}</span>
                    {o.isCorrect ? <Check className="size-4 text-success" aria-label="Correct answer" /> : null}
                  </div>
                ))}
              </div>
              {d.explanation ? (
                <p className="mt-4 rounded-md bg-surface-sunken p-3 text-sm text-muted-foreground">
                  <strong className="text-foreground">Explanation:</strong> {d.explanation}
                </p>
              ) : null}
              {d.tags.length ? (
                <div className="mt-3 flex flex-wrap gap-1">
                  {d.tags.map((t) => (
                    <Badge key={t} tone="outline">
                      {t}
                    </Badge>
                  ))}
                </div>
              ) : null}
            </CardBody>
          </Card>
          {d.can.review ? (
            <Card className="border-primary">
              <CardHeader
                title={d.status === 'submitted' ? 'Department review' : 'Final approval'}
                description="Your decision and comment are recorded with the question."
              />
              <CardBody className="grid gap-3">
                <Textarea
                  placeholder="Comment (required to send back or reject)"
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  id="review-comment"
                  data-testid="review-comment"
                />
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    variant="danger"
                    onClick={() => act.mutate({ path: 'review', body: { decision: 'reject', comment: reviewNote } })}
                    disabled={reviewNote.trim().length < 3}
                    id="review-reject"
                  >
                    <X /> Reject
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      act.mutate({ path: 'review', body: { decision: 'changes_requested', comment: reviewNote } })
                    }
                    disabled={reviewNote.trim().length < 3}
                    id="review-changes"
                    data-testid="review-changes"
                  >
                    <CornerUpLeft /> Request changes
                  </Button>
                  <Button
                    onClick={() => act.mutate({ path: 'review', body: { decision: 'approve', comment: reviewNote } })}
                    loading={act.isPending}
                    id="review-approve"
                    data-testid="review-approve"
                  >
                    <Check /> Approve
                  </Button>
                </div>
              </CardBody>
            </Card>
          ) : null}
        </div>
        <div className="grid content-start gap-6">
          <AiAssist id={id} />
          <Card>
            <CardHeader title="History" />
            <CardBody>
              <ol className="grid gap-3 text-sm">
                <li className="text-muted-foreground">Created {fmtDateTime(d.createdAt)}</li>
                {d.reviews.map((r) => (
                  <li key={r.id} className="border-l-2 border-border pl-3">
                    <p>
                      <strong>{r.reviewer}</strong> · {human(r.decision)}{' '}
                      <span className="text-muted-foreground">
                        ({human(r.fromStatus)} → {human(r.toStatus)})
                      </span>
                    </p>
                    {r.comment ? <p className="text-muted-foreground">“{r.comment}”</p> : null}
                    <p className="text-xs text-muted-foreground">{fmtDateTime(r.createdAt)}</p>
                  </li>
                ))}
              </ol>
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Comments" />
            <CardBody className="grid gap-3">
              {d.comments.map((c) => (
                <div key={c.id} className="rounded-md bg-surface-sunken p-3 text-sm">
                  <p>{c.body}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {c.author} · {ago(c.createdAt)}
                  </p>
                </div>
              ))}
              <form
                className="grid gap-2"
                onSubmit={async (e) => {
                  e.preventDefault()
                  if (!comment.trim()) return
                  await api.post(`/questions/${id}/comments`, { body: comment }).catch((er) => toast.error(errMsg(er)))
                  setComment('')
                  refresh()
                }}
              >
                <Textarea
                  className="min-h-16"
                  placeholder="Add a comment…"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  id="comment-body"
                />
                <Button type="submit" variant="secondary" size="sm" className="justify-self-end" id="comment-add">
                  Comment
                </Button>
              </form>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  )
}

export function ReviewQueue() {
  const qc = useQueryClient()
  const [f, setF] = useState({ section: '', difficulty: '' })
  const [sel, setSel] = useState<string[]>([])
  const qs = new URLSearchParams({
    ...(f.section && { section: f.section }),
    ...(f.difficulty && { difficulty: f.difficulty }),
  })
  const q = useQuery({
    queryKey: ['review-queue', qs.toString()],
    queryFn: () => api.get<StaffQuestion[]>(`/review-queue?${qs}`),
  })
  const bulk = useMutation({
    mutationFn: (decision: 'approve' | 'changes_requested') =>
      api.post<Array<{ ok: boolean }>>('/review-queue/bulk', {
        ids: sel,
        decision,
        comment: decision === 'approve' ? '' : 'Please revise (bulk review)',
      }),
    onSuccess: (r) => {
      toast.success(`${r.filter((x) => x.ok).length} updated`)
      setSel([])
      void qc.invalidateQueries({ queryKey: ['review-queue'] })
    },
  })
  const rows = q.data ?? []
  return (
    <div>
      <PageHeader
        title="Review queue"
        description="Department stage: submitted questions. Final stage: department-approved questions."
        actions={
          sel.length ? (
            <>
              <Button variant="secondary" onClick={() => bulk.mutate('changes_requested')} id="bulk-changes">
                <CornerUpLeft /> Send back {sel.length}
              </Button>
              <Button onClick={() => bulk.mutate('approve')} loading={bulk.isPending} id="bulk-approve">
                <Check /> Approve {sel.length}
              </Button>
            </>
          ) : null
        }
      />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-border p-3">
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={f.section}
            onChange={(e) => setF({ ...f, section: e.target.value })}
            aria-label="Section"
            id="rq-section"
          >
            <option value="">All sections</option>
            {SECTION_CODES.map((s) => (
              <option key={s} value={s}>
                {SECTION_NAMES[s]}
              </option>
            ))}
          </Select>
          <Select
            className="w-full min-w-0 sm:w-auto"
            value={f.difficulty}
            onChange={(e) => setF({ ...f, difficulty: e.target.value })}
            aria-label="Difficulty"
            id="rq-difficulty"
          >
            <option value="">Any difficulty</option>
            {DIFFICULTIES.map((d) => (
              <option key={d} value={d}>
                {human(d)}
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
        ) : rows.length === 0 ? (
          <div className="p-6">
            <EmptyState title="Nothing to review">You're all caught up.</EmptyState>
          </div>
        ) : (
          <Table label="Review queue">
            <THead>
              <TR>
                <TH className="w-8">
                  <Checkbox
                    aria-label="Select all"
                    checked={sel.length === rows.length}
                    onChange={(e) => setSel(e.target.checked ? rows.map((r) => r.id) : [])}
                  />
                </TH>
                <TH>Question</TH>
                <TH>Stage</TH>
                <TH>Section</TH>
                <TH>Author</TH>
                <TH>Waiting</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>
                    <Checkbox
                      aria-label="Select"
                      checked={sel.includes(r.id)}
                      onChange={(e) => setSel(e.target.checked ? [...sel, r.id] : sel.filter((x) => x !== r.id))}
                    />
                  </TD>
                  <TD className="max-w-md">
                    <Link
                      to={`/questions/${r.id}`}
                      className="line-clamp-2 font-medium hover:text-primary"
                      data-testid="rq-row"
                    >
                      {r.stem}
                    </Link>
                  </TD>
                  <TD>
                    <Badge tone={r.status === 'submitted' ? 'primary' : 'warning'}>
                      {r.status === 'submitted' ? 'Department' : 'Final'}
                    </Badge>
                  </TD>
                  <TD>
                    {r.sectionCode} · {human(r.difficulty)}
                  </TD>
                  <TD className="text-muted-foreground">{r.authorName}</TD>
                  <TD className="whitespace-nowrap text-muted-foreground">{ago(r.updatedAt)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Card>
    </div>
  )
}
