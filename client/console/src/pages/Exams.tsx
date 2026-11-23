import { useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Plus,
  Rocket,
  Trash2,
  XCircle,
  AlertTriangle,
} from 'lucide-react'
import { DEFAULT_THRESHOLDS, DEFAULT_VIOLATION_POLICY, SECTION_CODES, SECTION_NAMES } from '@diu/domain'
import type { ExamRow, PreflightReport } from '@diu/schemas'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Checkbox,
  cn,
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
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from '@diu/ui'
import { api, ApiError } from '../lib/api'
import { useCan } from '../lib/auth'
import { fmtDateTime, fromLocalInput, human, toLocalInput } from '../lib/format'
import { ErrorBox, errMsg, StatusBadge, useExams } from '../app/common'

export function ExamList() {
  const can = useCan()
  const exams = useExams()
  return (
    <div>
      <PageHeader
        title="Exams"
        description="The centralized admission exam and its slots."
        actions={
          can('exam.manage') ? (
            <Button asChild>
              <Link to="/exams/new" id="new-exam" data-testid="new-exam">
                <Plus /> New exam
              </Link>
            </Button>
          ) : null
        }
      />
      {exams.isLoading ? (
        <Skeleton className="h-48" />
      ) : exams.error ? (
        <ErrorBox error={exams.error} retry={exams.refetch} />
      ) : exams.data!.length === 0 ? (
        <EmptyState
          icon={<CalendarPlus />}
          title="No exams yet"
          action={
            can('exam.manage') ? (
              <Button asChild>
                <Link to="/exams/new">Create the first exam</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Card>
          <ResponsiveTable
            caption="Exams"
            rows={exams.data!}
            rowKey={(e) => e.id}
            columns={[
              {
                key: 'exam',
                header: 'Exam',
                cell: (e) => (
                  <>
                    <Link to={`/exams/${e.id}`} className="font-medium hover:text-primary" data-testid="exam-row">
                      {e.title}
                    </Link>
                    <p className="text-xs font-normal text-muted-foreground">
                      {e.sections.reduce((a, s) => a + s.count, 0)} questions · {e.durationMin} min ·{' '}
                      {e.securityProfile}
                    </p>
                  </>
                ),
                cardCell: (e) => (
                  <>
                    <Link
                      to={`/exams/${e.id}`}
                      className="font-medium hover:text-primary inline-flex min-h-11 items-center"
                    >
                      {e.title}
                    </Link>
                    <p className="text-xs font-normal text-muted-foreground">
                      {e.sections.reduce((a, s) => a + s.count, 0)} questions · {e.durationMin} min ·{' '}
                      {e.securityProfile}
                    </p>
                  </>
                ),
              },
              {
                key: 'status',
                header: 'Status',
                cell: (e) => (
                  <>
                    <StatusBadge value={e.status} />{' '}
                    {e.locked ? <Lock className="inline size-3 text-muted-foreground" aria-label="Locked" /> : null}
                  </>
                ),
              },
              {
                key: 'slot',
                header: 'First slot',
                className: 'whitespace-nowrap',
                cell: (e) => fmtDateTime(e.slots[0]?.startAt),
              },
              {
                key: 'registered',
                header: 'Registered',
                className: 'tabular-nums',
                cell: (e) => e.slots.reduce((a, s) => a + s.registered, 0),
              },
              {
                key: 'release',
                header: 'Release',
                className: 'whitespace-nowrap',
                cell: (e) => (e.releasedAt ? <Badge tone="success">Released</Badge> : fmtDateTime(e.releaseAt)),
              },
            ]}
          />
        </Card>
      )}
    </div>
  )
}

type Draft = {
  title: string
  regStartAt: string
  regEndAt: string
  durationMin: number
  sections: Array<{ sectionCode: string; count: number; difficultyMix: { easy: number; medium: number; hard: number } }>
  thresholds: typeof DEFAULT_THRESHOLDS
  securityProfile: 'LAB' | 'REMOTE'
  reconnectLimitSec: number
  webcamRequired: boolean
  violationPolicy: {
    warnAfter: number
    terminateAtScore: number
    afterTerminate: string
    focusLostGraceMs: number
    limits: Record<string, number>
  }
  releaseAt: string | null
  sebConfigKey: string
  renderMode: 'text' | 'image'
  ipAllowlist: string
}

const defaultDraft = (): Draft => ({
  title: '',
  regStartAt: new Date().toISOString(),
  regEndAt: new Date(Date.now() + 14 * 86400_000).toISOString(),
  durationMin: 54,
  sections: SECTION_CODES.map((c) => ({ sectionCode: c, count: 10, difficultyMix: { easy: 3, medium: 5, hard: 2 } })),
  thresholds: { ...DEFAULT_THRESHOLDS },
  securityProfile: 'REMOTE',
  reconnectLimitSec: 120,
  webcamRequired: false,
  violationPolicy: {
    warnAfter: DEFAULT_VIOLATION_POLICY.warnAfter,
    terminateAtScore: DEFAULT_VIOLATION_POLICY.terminateAtScore,
    afterTerminate: DEFAULT_VIOLATION_POLICY.afterTerminate,
    focusLostGraceMs: DEFAULT_VIOLATION_POLICY.focusLostGraceMs,
    limits: { ...(DEFAULT_VIOLATION_POLICY.limits as Record<string, number>) },
  },
  releaseAt: null,
  sebConfigKey: '',
  renderMode: 'text',
  ipAllowlist: '',
})

const STEPS = ['Basics', 'Sections', 'Thresholds', 'Security', 'Release'] as const

export function ExamBuilder() {
  const { id } = useParams()
  const navigate = useNavigate()
  const qc = useQueryClient()
  const existing = useQuery({ queryKey: ['exam', id], queryFn: () => api.get<ExamRow>(`/exams/${id}`), enabled: !!id })
  const [step, setStep] = useState(0)
  const [d, setD] = useState<Draft | null>(null)
  const e = existing.data
  const draft: Draft =
    d ??
    (e
      ? {
          ...defaultDraft(),
          title: e.title,
          regStartAt: e.regStartAt,
          regEndAt: e.regEndAt,
          durationMin: e.durationMin,
          sections: e.sections.map((s) => ({
            sectionCode: s.sectionCode,
            count: s.count,
            difficultyMix: {
              easy: s.difficultyMix.easy ?? 0,
              medium: s.difficultyMix.medium ?? 0,
              hard: s.difficultyMix.hard ?? 0,
            },
          })),
          thresholds: { ...DEFAULT_THRESHOLDS, ...(e.thresholds as Partial<typeof DEFAULT_THRESHOLDS>) },
          securityProfile: e.securityProfile,
          reconnectLimitSec: e.reconnectLimitSec,
          webcamRequired: e.webcamRequired,
          violationPolicy: {
            ...defaultDraft().violationPolicy,
            ...(e.violationPolicy as object),
            limits: {
              ...defaultDraft().violationPolicy.limits,
              ...((e.violationPolicy as { limits?: Record<string, number> }).limits ?? {}),
            },
          },
          releaseAt: e.releaseAt,
          renderMode: e.renderMode,
          ipAllowlist: e.ipAllowlist.join('\n'),
        }
      : defaultDraft())
  const set = (patch: Partial<Draft>) => setD({ ...draft, ...patch })
  const save = useMutation({
    mutationFn: async () => {
      const { sebConfigKey, releaseAt, ipAllowlist, ...rest } = draft
      const body = {
        ...rest,
        ipAllowlist: ipAllowlist
          .split(/[\s,]+/)
          .map((x) => x.trim())
          .filter(Boolean),
        ...(sebConfigKey ? { sebConfigKey } : {}),
        ...(id ? {} : { releaseAt }),
      }
      if (id) {
        const locked = e?.locked
        const patch = locked
          ? {
              title: body.title,
              regStartAt: body.regStartAt,
              regEndAt: body.regEndAt,
              thresholds: body.thresholds,
              ipAllowlist: body.ipAllowlist,
            }
          : body
        const r = await api.patch<ExamRow>(`/exams/${id}`, patch)
        if (releaseAt && releaseAt !== e?.releaseAt) await api.put(`/exams/${id}/release`, { releaseAt })
        return r
      }
      return api.post<ExamRow>('/exams', body)
    },
    onSuccess: (r) => {
      toast.success('Exam saved')
      void qc.invalidateQueries({ queryKey: ['exams'] })
      void qc.invalidateQueries({ queryKey: ['exam', r.id] })
      navigate(`/exams/${r.id}`)
    },
    onError: (err) => toast.error(errMsg(err)),
  })
  if (id && existing.isLoading) return <Skeleton className="h-96" />
  const total = draft.sections.reduce((a, s) => a + s.count, 0)
  return (
    <div>
      <PageHeader title={id ? 'Edit exam' : 'New exam'} breadcrumb={<Link to="/exams">Exams</Link>} />
      {e?.locked ? (
        <Alert tone="warning" className="mb-4" title="Structural settings are locked">
          Candidates have started. Only the title, registration window, thresholds and release time can change.
        </Alert>
      ) : null}
      <ol className="mb-6 flex flex-wrap gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              onClick={() => setStep(i)}
              id={`step-${i}`}
              className={cn(
                'flex items-center gap-2 rounded-full px-3 py-1.5 text-sm',
                i === step ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground',
              )}
              aria-current={i === step ? 'step' : undefined}
            >
              <span className="tabular-nums">{i + 1}</span> {s}
            </button>
          </li>
        ))}
      </ol>
      <Card>
        <CardBody className="grid gap-4">
          {step === 0 ? (
            <>
              <Field label="Title">
                {(p) => (
                  <Input
                    {...p}
                    id="ex-title"
                    data-testid="ex-title"
                    value={draft.title}
                    onChange={(ev) => set({ title: ev.target.value })}
                    placeholder="DIU Admission Test — Spring 2027"
                  />
                )}
              </Field>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Registration opens (Dhaka time)">
                  {(p) => (
                    <Input
                      {...p}
                      id="ex-reg-start"
                      type="datetime-local"
                      value={toLocalInput(draft.regStartAt)}
                      onChange={(ev) => set({ regStartAt: fromLocalInput(ev.target.value) ?? draft.regStartAt })}
                    />
                  )}
                </Field>
                <Field label="Registration closes">
                  {(p) => (
                    <Input
                      {...p}
                      id="ex-reg-end"
                      type="datetime-local"
                      value={toLocalInput(draft.regEndAt)}
                      onChange={(ev) => set({ regEndAt: fromLocalInput(ev.target.value) ?? draft.regEndAt })}
                    />
                  )}
                </Field>
                <Field label="Duration (minutes)">
                  {(p) => (
                    <Input
                      {...p}
                      id="ex-duration"
                      type="number"
                      min={5}
                      max={300}
                      value={draft.durationMin}
                      disabled={e?.locked}
                      onChange={(ev) => set({ durationMin: Number(ev.target.value) })}
                    />
                  )}
                </Field>
              </div>
              <p className="text-sm text-muted-foreground">
                Exam slots (morning/afternoon) are added on the exam page after saving.
              </p>
            </>
          ) : step === 1 ? (
            <>
              <p className="text-sm text-muted-foreground">
                {total} questions in total. The difficulty mix must add up to each section's count.
              </p>
              <Table label="Section difficulty mix">
                <THead>
                  <TR>
                    <TH>Section</TH>
                    <TH>Count</TH>
                    <TH>Easy</TH>
                    <TH>Medium</TH>
                    <TH>Hard</TH>
                    <TH />
                  </TR>
                </THead>
                <TBody>
                  {draft.sections.map((s, i) => {
                    const sum = s.difficultyMix.easy + s.difficultyMix.medium + s.difficultyMix.hard
                    const upd = (patch: Partial<typeof s>) =>
                      set({ sections: draft.sections.map((x, j) => (j === i ? { ...x, ...patch } : x)) })
                    const mix = (k: 'easy' | 'medium' | 'hard') => (
                      <Input
                        type="number"
                        min={0}
                        className="w-20"
                        disabled={e?.locked}
                        value={s.difficultyMix[k]}
                        aria-label={`${s.sectionCode} ${k}`}
                        onChange={(ev) => upd({ difficultyMix: { ...s.difficultyMix, [k]: Number(ev.target.value) } })}
                      />
                    )
                    return (
                      <TR key={i}>
                        <TD>
                          <Select
                            className="w-56"
                            disabled={e?.locked}
                            value={s.sectionCode}
                            onChange={(ev) => upd({ sectionCode: ev.target.value })}
                            aria-label="Section"
                          >
                            {SECTION_CODES.map((c) => (
                              <option key={c} value={c}>
                                {SECTION_NAMES[c]}
                              </option>
                            ))}
                          </Select>
                        </TD>
                        <TD>
                          <Input
                            type="number"
                            min={1}
                            className="w-20"
                            disabled={e?.locked}
                            value={s.count}
                            onChange={(ev) => upd({ count: Number(ev.target.value) })}
                            aria-label={`${s.sectionCode} count`}
                          />
                        </TD>
                        <TD>{mix('easy')}</TD>
                        <TD>{mix('medium')}</TD>
                        <TD>{mix('hard')}</TD>
                        <TD>
                          {sum !== s.count ? (
                            <Badge tone="danger">
                              {sum}/{s.count}
                            </Badge>
                          ) : (
                            <CheckCircle2 className="size-4 text-success" />
                          )}
                          {!e?.locked && draft.sections.length > 1 ? (
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label="Remove section"
                              onClick={() => set({ sections: draft.sections.filter((_, j) => j !== i) })}
                            >
                              <Trash2 />
                            </Button>
                          ) : null}
                        </TD>
                      </TR>
                    )
                  })}
                </TBody>
              </Table>
              {!e?.locked ? (
                <Button
                  variant="secondary"
                  className="justify-self-start"
                  onClick={() =>
                    set({
                      sections: [
                        ...draft.sections,
                        { sectionCode: 'MATH', count: 10, difficultyMix: { easy: 3, medium: 5, hard: 2 } },
                      ],
                    })
                  }
                  id="add-section"
                >
                  <Plus /> Add section
                </Button>
              ) : null}
            </>
          ) : step === 2 ? (
            <div className="grid gap-4 sm:grid-cols-2">
              {(
                [
                  ['overallMinPercent', 'Eligible: overall minimum %'],
                  ['sectionMinPercent', 'Section minimum % (below = failed section)'],
                  ['conditionalMinPercent', 'Conditionally eligible: overall minimum %'],
                  ['maxFailedSectionsForConditional', 'Conditionally eligible: max failed sections'],
                  ['negativeMarkingFactor', 'Negative marking per wrong answer (0 = off)'],
                ] as const
              ).map(([k, label]) => (
                <Field key={k} label={label}>
                  {(p) => (
                    <Input
                      {...p}
                      id={`th-${k}`}
                      type="number"
                      step={k === 'negativeMarkingFactor' ? 0.05 : 1}
                      value={draft.thresholds[k]}
                      onChange={(ev) => set({ thresholds: { ...draft.thresholds, [k]: Number(ev.target.value) } })}
                    />
                  )}
                </Field>
              ))}
            </div>
          ) : step === 3 ? (
            <div className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Security profile">
                  {(p) => (
                    <Select
                      {...p}
                      id="ex-profile"
                      disabled={e?.locked}
                      value={draft.securityProfile}
                      onChange={(ev) => set({ securityProfile: ev.target.value as 'LAB' | 'REMOTE' })}
                    >
                      <option value="REMOTE">REMOTE — any browser, detect + penalize</option>
                      <option value="LAB">LAB — Safe Exam Browser required</option>
                    </Select>
                  )}
                </Field>
                <Field label="Reconnect limit (seconds)" hint="Offline longer than this disqualifies (default 120)">
                  {(p) => (
                    <Input
                      {...p}
                      id="ex-reconnect"
                      type="number"
                      min={10}
                      disabled={e?.locked}
                      value={draft.reconnectLimitSec}
                      onChange={(ev) => set({ reconnectLimitSec: Number(ev.target.value) })}
                    />
                  )}
                </Field>
                {draft.securityProfile === 'LAB' ? (
                  <Field
                    label="SEB Config Key"
                    hint={e?.hasSebKey ? 'Configured — enter a new key to replace' : 'From your .seb configuration'}
                  >
                    {(p) => (
                      <Input
                        {...p}
                        id="ex-seb"
                        value={draft.sebConfigKey}
                        onChange={(ev) => set({ sebConfigKey: ev.target.value })}
                      />
                    )}
                  </Field>
                ) : null}
              </div>
              {draft.securityProfile === 'LAB' ? (
                <Field
                  label="Lab networks (CIDR, one per line)"
                  hint="Only these networks may start or answer. Empty = any network."
                >
                  {(p) => (
                    <textarea
                      {...p}
                      id="ex-ip"
                      className="min-h-16 w-full rounded-md border border-border-strong bg-surface px-3 py-2 font-mono text-sm"
                      value={draft.ipAllowlist}
                      onChange={(ev) => set({ ipAllowlist: ev.target.value })}
                      placeholder="10.20.0.0/16"
                    />
                  )}
                </Field>
              ) : null}
              <Field
                label="Question rendering"
                hint="Image mode renders each question server-side with the watermark baked in (text never reaches the page). Weaker accessibility."
              >
                {(p) => (
                  <Select
                    {...p}
                    id="ex-render"
                    disabled={e?.locked}
                    value={draft.renderMode}
                    onChange={(ev) => set({ renderMode: ev.target.value as 'text' | 'image' })}
                  >
                    <option value="text">Text (default, accessible)</option>
                    <option value="image">Image (anti-scraping)</option>
                  </Select>
                )}
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={draft.webcamRequired}
                  disabled={e?.locked}
                  onChange={(ev) => set({ webcamRequired: ev.target.checked })}
                  id="ex-webcam"
                />{' '}
                Require webcam proctoring (on-device detection + snapshots; needs object storage)
              </label>
              <h3 className="mt-2 font-semibold">Violation policy</h3>
              <div className="grid gap-4 sm:grid-cols-4">
                <Field label="Warn after (count)">
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      min={0}
                      disabled={e?.locked}
                      value={draft.violationPolicy.warnAfter}
                      onChange={(ev) =>
                        set({ violationPolicy: { ...draft.violationPolicy, warnAfter: Number(ev.target.value) } })
                      }
                    />
                  )}
                </Field>
                <Field label="Terminate at risk score">
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      min={1}
                      disabled={e?.locked}
                      value={draft.violationPolicy.terminateAtScore}
                      onChange={(ev) =>
                        set({
                          violationPolicy: { ...draft.violationPolicy, terminateAtScore: Number(ev.target.value) },
                        })
                      }
                    />
                  )}
                </Field>
                <Field label="Focus-loss grace (ms)">
                  {(p) => (
                    <Input
                      {...p}
                      type="number"
                      min={0}
                      disabled={e?.locked}
                      value={draft.violationPolicy.focusLostGraceMs}
                      onChange={(ev) =>
                        set({
                          violationPolicy: { ...draft.violationPolicy, focusLostGraceMs: Number(ev.target.value) },
                        })
                      }
                    />
                  )}
                </Field>
                <Field label="After termination">
                  {(p) => (
                    <Select
                      {...p}
                      disabled={e?.locked}
                      value={draft.violationPolicy.afterTerminate}
                      onChange={(ev) =>
                        set({ violationPolicy: { ...draft.violationPolicy, afterTerminate: ev.target.value } })
                      }
                    >
                      <option value="disqualify_pending_review">Disqualify pending review</option>
                      <option value="disqualify">Disqualify immediately</option>
                      <option value="none">No disqualification</option>
                    </Select>
                  )}
                </Field>
              </div>
              <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {Object.entries(draft.violationPolicy.limits).map(([k, v]) => (
                  <Field key={k} label={`${human(k)} — allowed`}>
                    {(p) => (
                      <Input
                        {...p}
                        type="number"
                        min={0}
                        disabled={e?.locked}
                        value={v}
                        onChange={(ev) =>
                          set({
                            violationPolicy: {
                              ...draft.violationPolicy,
                              limits: { ...draft.violationPolicy.limits, [k]: Number(ev.target.value) },
                            },
                          })
                        }
                      />
                    )}
                  </Field>
                ))}
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:max-w-sm">
              <Field
                label="Result release time (Dhaka)"
                hint="Must be after the last slot ends. You can postpone later."
              >
                {(p) => (
                  <Input
                    {...p}
                    id="ex-release"
                    type="datetime-local"
                    value={toLocalInput(draft.releaseAt)}
                    onChange={(ev) => set({ releaseAt: fromLocalInput(ev.target.value) })}
                  />
                )}
              </Field>
            </div>
          )}
          <div className="flex justify-between border-t border-border pt-4">
            <Button
              variant="secondary"
              onClick={() => setStep(Math.max(0, step - 1))}
              disabled={step === 0}
              id="step-prev"
            >
              <ChevronLeft /> Back
            </Button>
            <div className="flex gap-2">
              {step < STEPS.length - 1 ? (
                <Button variant="secondary" onClick={() => setStep(step + 1)} id="step-next">
                  Next <ChevronRight />
                </Button>
              ) : null}
              <Button
                onClick={() => save.mutate()}
                loading={save.isPending}
                disabled={draft.title.trim().length < 3}
                id="ex-save"
                data-testid="ex-save"
              >
                Save exam
              </Button>
            </div>
          </div>
        </CardBody>
      </Card>
    </div>
  )
}

export function ExamDetail() {
  const { id = '' } = useParams()
  const qc = useQueryClient()
  const can = useCan()
  const q = useQuery({ queryKey: ['exam', id], queryFn: () => api.get<ExamRow>(`/exams/${id}`) })
  const [slot, setSlot] = useState({ startAt: '', endAt: '', capacity: 1000, location: '' })
  const [report, setReport] = useState<PreflightReport | null>(null)
  const refresh = () => (
    void qc.invalidateQueries({ queryKey: ['exam', id] }),
    void qc.invalidateQueries({ queryKey: ['exams'] })
  )
  const mut = useMutation({
    mutationFn: (f: () => Promise<unknown>) => f(),
    onSuccess: () => (toast.success('Done'), refresh()),
    onError: (err) => {
      const details = (err as { details?: PreflightReport }).details
      if (details?.checks) setReport(details)
      toast.error(errMsg(err))
    },
  })
  if (q.isLoading) return <Skeleton className="h-96" />
  if (q.error) return <ErrorBox error={q.error} retry={q.refetch} />
  const e = q.data!
  const manage = can('exam.manage')
  return (
    <div>
      <PageHeader
        breadcrumb={<Link to="/exams">Exams</Link>}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {e.title} <StatusBadge value={e.status} />
            {e.locked ? (
              <Badge tone="outline">
                <Lock className="size-3" /> Locked
              </Badge>
            ) : null}
          </span>
        }
        description={`${e.sections.reduce((a, s) => a + s.count, 0)} questions · ${e.durationMin} min · ${e.securityProfile} · reconnect limit ${e.reconnectLimitSec}s`}
        actions={
          manage ? (
            <>
              <Button asChild variant="secondary">
                <Link to={`/exams/${id}/edit`} id="exam-edit">
                  Edit
                </Link>
              </Button>
              {e.securityProfile === 'LAB' ? (
                <Button
                  variant="secondary"
                  id="exam-seb"
                  onClick={async () => {
                    const pw = prompt('Optional SEB quit password (leave empty for none):') ?? ''
                    try {
                      const xml = await api.text(
                        `/exams/${id}/seb-config${pw ? `?quitPassword=${encodeURIComponent(pw)}` : ''}`,
                      )
                      const a = Object.assign(document.createElement('a'), {
                        href: URL.createObjectURL(new Blob([xml], { type: 'application/seb' })),
                        download: `diu-exam-${id.slice(-6)}.seb`,
                      })
                      a.click()
                    } catch (err) {
                      toast.error(errMsg(err))
                    }
                  }}
                >
                  SEB config
                </Button>
              ) : null}
              {e.status === 'draft' ? (
                <Button
                  onClick={() =>
                    mut.mutate(async () => setReport(await api.post<PreflightReport>(`/exams/${id}/preflight`)))
                  }
                  variant="secondary"
                  id="exam-preflight"
                  data-testid="exam-preflight"
                >
                  Run pre-flight
                </Button>
              ) : null}
              {e.status === 'draft' ? (
                <Button
                  onClick={() => mut.mutate(() => api.post(`/exams/${id}/publish`))}
                  loading={mut.isPending}
                  id="exam-publish"
                  data-testid="exam-publish"
                >
                  <Rocket /> Publish
                </Button>
              ) : null}
              {['scheduled', 'live'].includes(e.status) ? (
                <Button
                  variant="secondary"
                  onClick={() =>
                    confirm('Close the exam? Active candidates will be submitted.') &&
                    mut.mutate(() => api.post(`/exams/${id}/close`, { force: true }))
                  }
                  id="exam-close"
                >
                  Close exam
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      {report ? (
        <Card className="mb-6" data-testid="preflight-report">
          <CardHeader title={report.ok ? 'Pre-flight passed' : 'Pre-flight found problems'} />
          <CardBody>
            <ul className="grid gap-2 text-sm">
              {report.checks.map((c) => (
                <li key={c.id} className="flex gap-2">
                  {c.ok ? (
                    <CheckCircle2 className="size-4 shrink-0 text-success" />
                  ) : c.level === 'error' ? (
                    <XCircle className="size-4 shrink-0 text-danger" />
                  ) : (
                    <AlertTriangle className="size-4 shrink-0 text-warning" />
                  )}
                  <span>
                    <strong>{c.label}</strong> — <span className="text-muted-foreground">{c.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>
      ) : null}
      <Tabs defaultValue="slots">
        <TabsList>
          <TabsTrigger value="slots" id="tab-slots">
            Slots
          </TabsTrigger>
          <TabsTrigger value="setup" id="tab-setup">
            Setup
          </TabsTrigger>
          {manage ? (
            <TabsTrigger value="seats" id="tab-seats">
              Candidates & seats
            </TabsTrigger>
          ) : null}
          {can('release.manage') ? (
            <TabsTrigger value="release" id="tab-release">
              Release
            </TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="slots" className="mt-4 grid grid-cols-1 gap-4">
          <Card>
            <Table label="Exam slots">
              <THead>
                <TR>
                  <TH>Starts</TH>
                  <TH>Ends</TH>
                  <TH>Location</TH>
                  <TH>Registered</TH>
                  <TH />
                </TR>
              </THead>
              <TBody>
                {e.slots.length === 0 ? (
                  <TR>
                    <TD colSpan={5} className="py-8 text-center text-muted-foreground">
                      No slots yet
                    </TD>
                  </TR>
                ) : null}
                {e.slots.map((s) => (
                  <TR key={s.id}>
                    <TD>{fmtDateTime(s.startAt)}</TD>
                    <TD>{fmtDateTime(s.endAt)}</TD>
                    <TD>{s.location ?? '—'}</TD>
                    <TD className="tabular-nums">
                      {s.registered} / {s.capacity}
                    </TD>
                    <TD>
                      {manage && s.registered === 0 ? (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Delete slot"
                          onClick={() => mut.mutate(() => api.del(`/exams/${id}/slots/${s.id}`))}
                        >
                          <Trash2 />
                        </Button>
                      ) : null}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </Card>
          {manage && !['closed', 'results_released', 'archived'].includes(e.status) ? (
            <Card>
              <CardHeader title="Add a slot" />
              <CardBody>
                <form
                  className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:items-end xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_minmax(0,1fr)_auto]"
                  onSubmit={(ev) => {
                    ev.preventDefault()
                    mut.mutate(() =>
                      api.post(`/exams/${id}/slots`, {
                        startAt: fromLocalInput(slot.startAt),
                        endAt: fromLocalInput(slot.endAt),
                        capacity: slot.capacity,
                        location: slot.location || null,
                      }),
                    )
                  }}
                >
                  <Field label="Starts">
                    {(p) => (
                      <Input
                        {...p}
                        id="slot-start"
                        data-testid="slot-start"
                        type="datetime-local"
                        required
                        value={slot.startAt}
                        onChange={(ev) => setSlot({ ...slot, startAt: ev.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Ends">
                    {(p) => (
                      <Input
                        {...p}
                        id="slot-end"
                        data-testid="slot-end"
                        type="datetime-local"
                        required
                        value={slot.endAt}
                        onChange={(ev) => setSlot({ ...slot, endAt: ev.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Capacity">
                    {(p) => (
                      <Input
                        {...p}
                        id="slot-capacity"
                        type="number"
                        min={1}
                        value={slot.capacity}
                        onChange={(ev) => setSlot({ ...slot, capacity: Number(ev.target.value) })}
                      />
                    )}
                  </Field>
                  <Field label="Location (optional)">
                    {(p) => (
                      <Input
                        {...p}
                        id="slot-location"
                        value={slot.location}
                        onChange={(ev) => setSlot({ ...slot, location: ev.target.value })}
                        placeholder="Online / Lab 3"
                      />
                    )}
                  </Field>
                  <Button type="submit" id="slot-add" data-testid="slot-add">
                    <Plus /> Add
                  </Button>
                </form>
              </CardBody>
            </Card>
          ) : null}
        </TabsContent>
        <TabsContent value="setup" className="mt-4">
          <Card>
            <CardBody className="grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <p className="font-medium">Registration</p>
                <p className="text-muted-foreground">
                  {fmtDateTime(e.regStartAt)} → {fmtDateTime(e.regEndAt)}
                </p>
              </div>
              <div>
                <p className="font-medium">Release</p>
                <p className="text-muted-foreground">
                  {e.releasedAt ? `Released ${fmtDateTime(e.releasedAt)}` : fmtDateTime(e.releaseAt)}
                </p>
              </div>
              <div>
                <p className="font-medium">Sections</p>
                <ul className="text-muted-foreground">
                  {e.sections.map((s) => (
                    <li key={s.sectionCode}>
                      {SECTION_NAMES[s.sectionCode as keyof typeof SECTION_NAMES] ?? s.sectionCode}: {s.count} (
                      {s.difficultyMix.easy}/{s.difficultyMix.medium}/{s.difficultyMix.hard})
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="font-medium">Thresholds</p>
                <ul className="text-muted-foreground">
                  {Object.entries({ ...DEFAULT_THRESHOLDS, ...e.thresholds }).map(([k, v]) => (
                    <li key={k}>
                      {human(k)}: {v}
                    </li>
                  ))}
                </ul>
              </div>
            </CardBody>
          </Card>
        </TabsContent>
        {manage ? (
          <TabsContent value="seats" className="mt-4">
            <Seats exam={e} />
          </TabsContent>
        ) : null}
        {can('release.manage') ? (
          <TabsContent value="release" className="mt-4">
            <ReleaseCenter exam={e} onChange={refresh} />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  )
}

function Seats({ exam }: { exam: ExamRow }) {
  const [slot, setSlot] = useState(exam.slots[0]?.id ?? '')
  const q = useQuery({
    queryKey: ['regs', exam.id, slot],
    queryFn: () =>
      api.get<Array<{ id: string; seat: string | null; status: string; name: string; email: string; program: string }>>(
        `/exams/${exam.id}/registrations${slot ? `?slot=${slot}` : ''}`,
      ),
  })
  const auto = useMutation({
    mutationFn: () =>
      api.post<{ assigned: number }>(
        `/exams/${exam.id}/seats/auto`,
        { slotId: slot, prefix: 'S' },
        { timeoutMs: 60_000 },
      ),
    onSuccess: (r) => (toast.success(`${r.assigned} seats assigned`), void q.refetch()),
    onError: (err) => toast.error(errMsg(err)),
  })
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
        <Select
          className="w-full min-w-0 sm:w-auto"
          value={slot}
          onChange={(ev) => setSlot(ev.target.value)}
          aria-label="Slot"
        >
          {exam.slots.map((s) => (
            <option key={s.id} value={s.id}>
              {fmtDateTime(s.startAt)} {s.location ? `· ${s.location}` : ''}
            </option>
          ))}
        </Select>
        {exam.securityProfile === 'LAB' ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => auto.mutate()}
            disabled={!slot}
            loading={auto.isPending}
            id="seats-auto"
          >
            Auto-assign seats
          </Button>
        ) : null}
        <span className="ml-auto text-sm text-muted-foreground">{q.data?.length ?? 0} registered</span>
      </div>
      <Table label="Registered candidates">
        <THead>
          <TR>
            <TH>Seat</TH>
            <TH>Candidate</TH>
            <TH>Program</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          {(q.data ?? []).slice(0, 500).map((r) => (
            <TR key={r.id}>
              <TD className="font-mono">{r.seat ?? '—'}</TD>
              <TD>
                <p className="font-medium">{r.name}</p>
                <p className="text-xs text-muted-foreground">{r.email}</p>
              </TD>
              <TD>{r.program}</TD>
              <TD>
                <StatusBadge value={r.status === 'started' ? 'active' : r.status} />
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </Card>
  )
}

function ReleaseCenter({ exam, onChange }: { exam: ExamRow; onChange: () => void }) {
  const rel = useQuery({
    queryKey: ['release', exam.id],
    queryFn: () =>
      api.get<{
        releaseAt: string | null
        releasedAt: string | null
        counts: Array<{ status: string; n: number }>
        history: Array<{
          id: string
          scheduledAt: string
          executedAt: string | null
          status: string
          counts: Record<string, number>
        }>
      }>(`/exams/${exam.id}/release`),
  })
  const report = useQuery({
    queryKey: ['release-report', exam.id],
    queryFn: () =>
      api.get<{
        sent: number
        failed: number
        pending: number
        bounced: number
        failures: Array<{ email: string; error: string | null }>
      }>(`/exams/${exam.id}/release/report`),
    enabled: !!exam.releasedAt,
    refetchInterval: 10_000,
  })
  const [at, setAt] = useState(toLocalInput(exam.releaseAt))
  const [now] = useState(() => Date.now())
  const [reason, setReason] = useState('')
  // One Idempotency-Key per release action, reused while the same action is retried after a failure; cleared on success.
  const keys = useRef(new Map<string, string>())
  const keyFor = (action: string, fingerprint = '') => {
    const id = `${action}:${fingerprint}`
    if (!keys.current.has(id)) keys.current.set(id, crypto.randomUUID())
    return keys.current.get(id)!
  }
  const qc = useQueryClient()
  const mut = useMutation({
    mutationFn: ({ run }: { action: string; run: () => Promise<unknown> }) => run(),
    onSuccess: (r) => {
      keys.current.clear()
      toast.success(
        typeof r === 'object' && r && 'changed' in r
          ? `Recomputed: ${(r as { changed: number }).changed} changed`
          : 'Saved',
      )
      onChange()
      void qc.invalidateQueries({ queryKey: ['release', exam.id] })
    },
    onError: (e) => {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 409) keys.current.clear() // a cached 4xx must not mask a fixed state; 409 = still in progress, keep the key
      toast.error(errMsg(e))
    },
  })
  const busy = (action: string) => mut.isPending && mut.variables.action === action
  const withheld = rel.data?.counts.find((c) => c.status === 'withheld')?.n ?? 0
  const released = rel.data?.counts.find((c) => c.status === 'released')?.n ?? 0
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader
          title="Scheduled release"
          description="Every result is published at once, by email and in the portal (§11.7)."
        />
        <CardBody className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-md bg-warning-soft p-3">
              <p className="text-xs text-muted-foreground">Withheld</p>
              <p className="text-2xl font-semibold tabular-nums text-warning" data-testid="withheld-count">
                {withheld}
              </p>
            </div>
            <div className="rounded-md bg-success-soft p-3">
              <p className="text-xs text-muted-foreground">Released</p>
              <p className="text-2xl font-semibold tabular-nums text-success" data-testid="released-count">
                {released}
              </p>
            </div>
          </div>
          {exam.releasedAt ? (
            <Alert tone="success" title={`Released ${fmtDateTime(exam.releasedAt)}`} />
          ) : (
            <>
              <Field label="Release at (Dhaka time)">
                {(p) => (
                  <Input
                    {...p}
                    id="release-at"
                    data-testid="release-at"
                    type="datetime-local"
                    value={at}
                    onChange={(e) => setAt(e.target.value)}
                  />
                )}
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  onClick={() =>
                    mut.mutate({
                      action: 'schedule',
                      run: () =>
                        api.put(
                          `/exams/${exam.id}/release`,
                          { releaseAt: fromLocalInput(at) },
                          { idempotencyKey: keyFor('schedule', at) },
                        ),
                    })
                  }
                  disabled={!at || mut.isPending}
                  loading={busy('schedule')}
                  id="release-save"
                  data-testid="release-save"
                >
                  {exam.releaseAt ? 'Reschedule / postpone' : 'Schedule release'}
                </Button>
                {exam.releaseAt && Date.parse(exam.releaseAt) <= now ? (
                  <Button
                    variant="secondary"
                    onClick={() =>
                      mut.mutate({
                        action: 'execute',
                        // No timeout: the release can queue behind a long recompute (D-27 lock order, D-28) and is
                        // idempotent, so wait for it instead of showing a false connection error.
                        run: () =>
                          api.post(
                            `/exams/${exam.id}/release/execute`,
                            {},
                            { idempotencyKey: keyFor('execute'), timeoutMs: 0 },
                          ),
                      })
                    }
                    disabled={mut.isPending}
                    loading={busy('execute')}
                    id="release-now"
                    data-testid="release-now"
                  >
                    Release now
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title={exam.releasedAt ? 'Delivery report' : 'Recompute'} />
        <CardBody className="grid gap-3">
          {exam.releasedAt && report.data ? (
            <>
              <div className="grid grid-cols-3 gap-2 text-center text-sm" data-testid="delivery-report">
                <div className="rounded-md bg-success-soft p-2">
                  Sent <p className="text-lg font-semibold">{report.data.sent}</p>
                </div>
                <div className="rounded-md bg-muted p-2">
                  Pending <p className="text-lg font-semibold">{report.data.pending}</p>
                </div>
                <div className="rounded-md bg-danger-soft p-2">
                  Failed <p className="text-lg font-semibold">{report.data.failed}</p>
                </div>
              </div>
              {report.data.failures.length ? (
                <ul className="max-h-40 overflow-auto text-xs text-muted-foreground">
                  {report.data.failures.map((f) => (
                    <li key={f.email}>
                      {f.email}: {f.error}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : (
            <>
              <p className="text-sm text-muted-foreground">
                After fixing an answer key or changing thresholds, recompute every result. Previous values are kept in
                each result's history.
              </p>
              <Input
                placeholder="Reason (required)"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                id="recompute-reason"
              />
              <Button
                variant="secondary"
                disabled={reason.trim().length < 3 || mut.isPending}
                loading={busy('recompute')}
                onClick={() =>
                  // No client timeout: recompute walks every result (30k at plan scale) and isn't idempotent; aborting early would
                  // invite a second, concurrent run (D-27).
                  mut.mutate({
                    action: 'recompute',
                    run: () => api.post(`/exams/${exam.id}/recompute`, { reason }, { timeoutMs: 0 }),
                  })
                }
                id="recompute"
              >
                Recompute results
              </Button>
            </>
          )}
          {rel.data?.history.length ? (
            <ul className="mt-2 grid gap-1 border-t border-border pt-3 text-xs text-muted-foreground">
              {rel.data.history.map((h) => (
                <li key={h.id}>
                  {human(h.status)} · {fmtDateTime(h.scheduledAt)}
                  {h.executedAt ? ` · executed ${fmtDateTime(h.executedAt)}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </CardBody>
      </Card>
    </div>
  )
}
