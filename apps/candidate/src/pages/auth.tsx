import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, CircleCheck } from 'lucide-react'
import { Alert, Button, Card, Field, Input, Select, Stepper, toast, useTurnstile } from '@diu/ui'
import { api, ApiError } from '../lib/api'
import { login, reloadMe } from '../features/auth/session'
import { useAuth } from '../features/auth/store'
import { CAMPUS_SRCSET } from '../lib/brand'
import {
  FIELD_ID,
  firstInvalid,
  SIGNUP_STEPS,
  stepForErrors,
  validateStep,
  type SignupFields,
} from '../lib/signupSteps'

function AuthCard({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-2 lg:items-start lg:gap-12 lg:py-10">
      <div className="mx-auto w-full max-w-md">
        <Card className="p-6 sm:p-8">
          <h1 className="font-display text-xl font-bold tracking-tight">{title}</h1>
          {subtitle ? <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p> : null}
          <div className="mt-6">{children}</div>
        </Card>
      </div>
      <AuthAside />
    </div>
  )
}

const AUTH_FACTS = ['54 minutes, 50 questions', 'Online or in a campus lab', 'Results published to everyone at once']

/** Campus photo panel beside the form (lg and up only; `display: none` below, so the lazy image is never fetched there). */
function AuthAside() {
  return (
    <aside
      aria-label="About the DIU admission test"
      className="isolate sticky top-24 hidden min-h-[28rem] overflow-hidden rounded-3xl bg-brand-navy text-on-brand shadow-pop lg:flex lg:h-[calc(100dvh-8rem)] lg:flex-col lg:justify-end"
    >
      <img
        src="/brand/campus-768.webp"
        srcSet={CAMPUS_SRCSET}
        sizes="50vw"
        width={1280}
        height={533}
        loading="lazy"
        decoding="async"
        alt=""
        aria-hidden
        className="absolute inset-0 -z-20 size-full object-cover"
      />
      <div
        aria-hidden
        className="absolute inset-0 -z-10 bg-linear-to-t from-brand-navy via-brand-navy/80 to-brand-navy/40"
      />
      <div className="grid gap-5 p-8">
        <img src="/brand/crest-128.png" width="64" height="64" alt="" className="size-16" loading="lazy" />
        <p className="font-display text-3xl font-bold leading-tight tracking-tight">One test. Every DIU program.</p>
        <ul className="grid gap-2 text-sm">
          {AUTH_FACTS.map((t) => (
            <li key={t} className="flex items-center gap-2">
              <CircleCheck className="size-4 shrink-0 text-brand-green" aria-hidden />
              {t}
            </li>
          ))}
        </ul>
      </div>
    </aside>
  )
}

const SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined
const errText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong')

export function Login() {
  const navigate = useNavigate()
  const status = useAuth((s) => s.status)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ts = useTurnstile(SITE_KEY)
  if (status === 'signed_in') return <Navigate to="/dashboard" replace />
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await login(email, password, ts.token)
      navigate('/dashboard')
    } catch (err) {
      setError(
        err instanceof ApiError && err.code === 'RATE_LIMITED'
          ? 'Too many attempts. Wait a minute and try again.'
          : errText(err),
      )
    } finally {
      setBusy(false)
      if (ts.required) ts.reset()
    }
  }
  return (
    <AuthCard title="Sign in" subtitle="Use the email and password you registered with.">
      <form className="grid gap-4" onSubmit={submit} noValidate>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="Email">
          {(p) => (
            <Input
              {...p}
              id="login-email"
              data-testid="login-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Field label="Password">
          {(p) => (
            <Input
              {...p}
              id="login-password"
              data-testid="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
        {ts.widget}
        <Button
          type="submit"
          loading={busy}
          disabled={ts.required && !ts.token}
          id="login-submit"
          data-testid="login-submit"
        >
          Sign in
        </Button>
        <div className="flex justify-between text-sm">
          <Link className="text-primary hover:underline" to="/forgot" id="link-forgot" viewTransition>
            Forgot password?
          </Link>
          <Link className="text-primary hover:underline" to="/signup" id="link-signup" viewTransition>
            Create account
          </Link>
        </div>
      </form>
    </AuthCard>
  )
}

type Program = { id: string; code: string; name: string; faculty: string }

const GROUPS: Record<string, string> = {
  science: 'Science',
  business_studies: 'Business Studies',
  humanities: 'Humanities',
  other: 'Other',
}
const LAST = SIGNUP_STEPS.length - 1

/** Guided 3-step sign-up (R-067). One state object and one POST /auth/register, same body as the single-page form. */
export function Signup() {
  const navigate = useNavigate()
  const programs = useQuery({ queryKey: ['programs'], queryFn: () => api.get<Program[]>('/programs/public') })
  const [f, setF] = useState<SignupFields>({
    fullName: '',
    email: '',
    phone: '',
    programId: '',
    sscGpa: '',
    hscGpa: '',
    hscGroup: 'science',
    password: '',
  })
  const [step, setStep] = useState(0)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ts = useTurnstile(SITE_KEY)
  const headingRef = useRef<HTMLHeadingElement>(null)
  // Where focus goes after the next render: the step heading, or a field id. Never set on first render.
  const focusNext = useRef<string | null>(null)
  useEffect(() => {
    const t = focusNext.current
    focusNext.current = null
    if (t === 'heading') headingRef.current?.focus()
    else if (t) document.getElementById(t)?.focus()
  }, [step, errors])
  const set = (k: keyof SignupFields) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value })
  const goTo = (n: number) => {
    if (step === LAST) ts.reset()
    focusNext.current = 'heading'
    setError(null)
    setStep(n)
  }
  const next = () => {
    const local: Record<string, string> = { ...validateStep(step, f) }
    if (
      step === 0 &&
      !local.email &&
      (document.getElementById(FIELD_ID.email) as HTMLInputElement | null)?.validity.typeMismatch
    )
      local.email = 'Enter a valid email address'
    setErrors(local)
    const bad = firstInvalid(step, local)
    if (bad) focusNext.current = FIELD_ID[bad]
    else goTo(step + 1)
  }
  const groups = Object.entries(
    (programs.data ?? []).reduce<Record<string, Program[]>>((acc, pr) => ((acc[pr.faculty] ??= []).push(pr), acc), {}),
  )
  const programName = programs.data?.find((p) => p.id === f.programId)?.name
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (step < LAST) return next()
    const local: Record<string, string> = validateStep(LAST, f)
    setErrors(local)
    if (Object.keys(local).length) {
      const bad = Object.keys(local)[0] as keyof typeof FIELD_ID
      focusNext.current = FIELD_ID[bad] ?? null
      return
    }
    setBusy(true)
    setError(null)
    try {
      await api.post('/auth/register', {
        ...f,
        sscGpa: Number(f.sscGpa),
        hscGpa: Number(f.hscGpa),
        turnstileToken: ts.token,
      })
      navigate(`/verify?email=${encodeURIComponent(f.email.trim().toLowerCase())}`)
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors)
        const d = err.details as { warning?: string } | undefined
        setError(d?.warning ? `${err.message}: ${d.warning}` : err.message)
        // Show the step that owns the failing field.
        const at = stepForErrors(err.fieldErrors)
        const bad = firstInvalid(at, err.fieldErrors)
        if (at !== step) setStep(at)
        focusNext.current = bad ? FIELD_ID[bad] : null
      } else setError('Something went wrong')
    } finally {
      setBusy(false)
      if (ts.required) ts.reset()
    }
  }
  return (
    <AuthCard title="Create your account" subtitle="Candidates only. Staff accounts are created by invitation.">
      <form className="grid gap-5" onSubmit={submit} noValidate>
        <Stepper steps={SIGNUP_STEPS} current={step} label="Sign-up progress" />
        <h2
          ref={headingRef}
          tabIndex={-1}
          aria-live="polite"
          data-testid="su-step"
          className="font-display text-lg font-semibold tracking-tight outline-none"
        >
          Step {step + 1} of {SIGNUP_STEPS.length}: {SIGNUP_STEPS[step]!.label}
        </h2>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <div key={step} className="grid gap-4 animate-[vt-in_200ms_ease_both] motion-reduce:animate-none">
          {step === 0 ? (
            <>
              <Field label="Full name" error={errors.fullName}>
                {(p) => (
                  <Input
                    {...p}
                    id="su-name"
                    data-testid="su-name"
                    autoComplete="name"
                    required
                    value={f.fullName}
                    onChange={set('fullName')}
                  />
                )}
              </Field>
              <Field label="Email" error={errors.email}>
                {(p) => (
                  <Input
                    {...p}
                    id="su-email"
                    data-testid="su-email"
                    type="email"
                    autoComplete="email"
                    required
                    value={f.email}
                    onChange={set('email')}
                  />
                )}
              </Field>
              <Field label="Mobile number" hint="Bangladeshi number, e.g. 01712345678" error={errors.phone}>
                {(p) => (
                  <Input
                    {...p}
                    id="su-phone"
                    data-testid="su-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={f.phone}
                    onChange={set('phone')}
                  />
                )}
              </Field>
              <Field
                label="Password"
                hint="At least 10 characters. A short phrase is easiest to remember."
                error={errors.password}
              >
                {(p) => (
                  <Input
                    {...p}
                    id="su-password"
                    data-testid="su-password"
                    type="password"
                    autoComplete="new-password"
                    required
                    value={f.password}
                    onChange={set('password')}
                  />
                )}
              </Field>
            </>
          ) : step === 1 ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="SSC GPA" error={errors.sscGpa}>
                  {(p) => (
                    <Input
                      {...p}
                      id="su-ssc"
                      data-testid="su-ssc"
                      type="number"
                      step="0.01"
                      min="1"
                      max="5"
                      required
                      value={f.sscGpa}
                      onChange={set('sscGpa')}
                    />
                  )}
                </Field>
                <Field label="HSC GPA" error={errors.hscGpa}>
                  {(p) => (
                    <Input
                      {...p}
                      id="su-hsc"
                      data-testid="su-hsc"
                      type="number"
                      step="0.01"
                      min="1"
                      max="5"
                      required
                      value={f.hscGpa}
                      onChange={set('hscGpa')}
                    />
                  )}
                </Field>
              </div>
              <Field label="HSC group" error={errors.hscGroup}>
                {(p) => (
                  <Select {...p} id="su-group" data-testid="su-group" value={f.hscGroup} onChange={set('hscGroup')}>
                    {Object.entries(GROUPS).map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </>
          ) : (
            <>
              <Field label="Intended program" error={errors.programId}>
                {(p) => (
                  <Select
                    {...p}
                    id="su-program"
                    data-testid="su-program"
                    required
                    value={f.programId}
                    onChange={set('programId')}
                  >
                    <option value="">{programs.isLoading ? 'Loading…' : 'Choose a program'}</option>
                    {groups.map(([fac, list]) => (
                      <optgroup key={fac} label={fac}>
                        {(list ?? []).map((pr) => (
                          <option key={pr.id} value={pr.id}>
                            {pr.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </Select>
                )}
              </Field>
              <section
                aria-label="Review your details"
                className="rounded-lg border border-border bg-surface-sunken p-4"
              >
                <div className="grid gap-3 text-sm">
                  <SummaryRow
                    title="Account"
                    onEdit={() => goTo(0)}
                    rows={[
                      ['Name', f.fullName.trim()],
                      ['Email', f.email.trim()],
                      ['Mobile', f.phone.trim()],
                    ]}
                  />
                  <SummaryRow
                    title="Academics"
                    onEdit={() => goTo(1)}
                    rows={[
                      ['SSC GPA', f.sscGpa],
                      ['HSC GPA', f.hscGpa],
                      ['HSC group', GROUPS[f.hscGroup] ?? f.hscGroup],
                    ]}
                  />
                  {programName ? <SummaryRow title="Program" rows={[['Intended program', programName]]} /> : null}
                </div>
              </section>
              {ts.widget}
            </>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {step > 0 ? (
            <Button type="button" variant="secondary" onClick={() => goTo(step - 1)} id="su-back" data-testid="su-back">
              <ArrowLeft /> Back
            </Button>
          ) : (
            <span />
          )}
          {step < LAST ? (
            <Button key="next" type="submit" id="su-next" data-testid="su-next">
              Next <ArrowRight />
            </Button>
          ) : (
            <Button
              key="submit"
              type="submit"
              loading={busy}
              disabled={ts.required && !ts.token}
              id="su-submit"
              data-testid="su-submit"
            >
              Create account
            </Button>
          )}
        </div>
        <p className="text-center text-sm text-muted-foreground">
          Already registered?{' '}
          <Link to="/login" id="link-login" className="text-primary underline underline-offset-2" viewTransition>
            Sign in
          </Link>
        </p>
      </form>
    </AuthCard>
  )
}

/** One block of the read-only review on the last sign-up step. */
function SummaryRow({ title, rows, onEdit }: { title: string; rows: [string, string][]; onEdit?: () => void }) {
  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
        {onEdit ? (
          <button
            type="button"
            onClick={onEdit}
            aria-label={`Edit ${title.toLowerCase()} details`}
            className="rounded-sm text-sm font-medium text-primary hover:underline"
          >
            Edit
          </button>
        ) : null}
      </div>
      <dl className="grid gap-1">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-wrap justify-between gap-x-3 break-all">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="font-medium text-foreground">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function useCooldown() {
  const [until, setUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (until <= now) return
    const t = setTimeout(() => setNow(Date.now()), 1000)
    return () => clearTimeout(t)
  }, [until, now])
  return {
    left: Math.max(0, Math.ceil((until - now) / 1000)),
    start: () => (setUntil(Date.now() + 60_000), setNow(Date.now())),
  }
}

export function Verify() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const user = useAuth((s) => s.user)
  const email = params.get('email') ?? user?.email ?? ''
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const cd = useCooldown()
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.post('/auth/verify-email', { email, code })
      toast.success('Email verified')
      if (user) {
        await reloadMe()
        navigate('/dashboard')
      } else navigate('/login')
    } catch (err) {
      setError(errText(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <AuthCard
      title="Verify your email"
      subtitle={`We sent a 6-digit code to ${email || 'your email'}. It expires in 10 minutes.`}
    >
      <form className="grid gap-4" onSubmit={submit}>
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="Verification code">
          {(p) => (
            <Input
              {...p}
              id="verify-code"
              data-testid="verify-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              pattern="\d{6}"
              className="h-12 text-center font-mono text-xl tracking-[0.5em]"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            />
          )}
        </Field>
        <Button
          type="submit"
          loading={busy}
          disabled={code.length !== 6}
          id="verify-submit"
          data-testid="verify-submit"
        >
          Verify
        </Button>
        <Button
          variant="ghost"
          id="verify-resend"
          disabled={cd.left > 0 || !email}
          onClick={async () => {
            await api.post('/auth/resend-otp', { email, purpose: 'verify_email' }).catch(() => undefined)
            cd.start()
            toast('If the address is registered, a new code is on its way.')
          }}
        >
          {cd.left > 0 ? `Resend code in ${cd.left}s` : 'Resend code'}
        </Button>
      </form>
    </AuthCard>
  )
}

export function Forgot() {
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ts = useTurnstile(SITE_KEY)
  return (
    <AuthCard title="Reset your password" subtitle="We'll email you a 6-digit code.">
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          const failed = await api.post('/auth/forgot', { email, turnstileToken: ts.token }).then(
            () => false,
            (err) =>
              err instanceof ApiError && (err.details as { reason?: string } | undefined)?.reason === 'CAPTCHA_FAILED',
          )
          setBusy(false)
          if (ts.required) ts.reset()
          if (failed) return setError('Please complete the security check and try again.')
          navigate(`/reset?email=${encodeURIComponent(email.trim().toLowerCase())}`)
        }}
      >
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="Email">
          {(p) => (
            <Input
              {...p}
              id="forgot-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        {ts.widget}
        <Button type="submit" loading={busy} disabled={ts.required && !ts.token} id="forgot-submit">
          Send code
        </Button>
      </form>
    </AuthCard>
  )
}

export function Reset() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const [f, setF] = useState({ code: '', password: '' })
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const email = params.get('email') ?? ''
  return (
    <AuthCard title="Choose a new password" subtitle={`Enter the code sent to ${email}.`}>
      <form
        className="grid gap-4"
        onSubmit={async (e) => {
          e.preventDefault()
          setBusy(true)
          setError(null)
          try {
            await api.post('/auth/reset', { email, ...f })
            toast.success('Password changed. Sign in with your new password.')
            navigate('/login')
          } catch (err) {
            const d = err instanceof ApiError ? (err.details as { warning?: string } | undefined) : undefined
            setError(d?.warning ? `${errText(err)}: ${d.warning}` : errText(err))
          } finally {
            setBusy(false)
          }
        }}
      >
        {error ? <Alert tone="danger">{error}</Alert> : null}
        <Field label="Code">
          {(p) => (
            <Input
              {...p}
              id="reset-code"
              inputMode="numeric"
              maxLength={6}
              value={f.code}
              onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, '') })}
            />
          )}
        </Field>
        <Field label="New password" hint="At least 10 characters">
          {(p) => (
            <Input
              {...p}
              id="reset-password"
              type="password"
              autoComplete="new-password"
              value={f.password}
              onChange={(e) => setF({ ...f, password: e.target.value })}
            />
          )}
        </Field>
        <Button type="submit" loading={busy} id="reset-submit">
          Change password
        </Button>
      </form>
    </AuthCard>
  )
}
