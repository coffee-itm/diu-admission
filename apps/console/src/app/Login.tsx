import { useState, type FormEvent } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router'
import { ShieldCheck } from 'lucide-react'
import type { LoginResponse, Me } from '@diu/schemas'
import { Alert, Button, Card, Field, Input, useTurnstile } from '@diu/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { errMsg } from './common'

type Step =
  | { kind: 'password' }
  | { kind: 'mfa'; token: string }
  | { kind: 'setup'; token: string; qr: string; secret: string }
  | { kind: 'codes'; codes: string[]; user: Me }

export function Login() {
  const navigate = useNavigate()
  const loc = useLocation() as { state?: { from?: string } }
  const status = useAuth((s) => s.status)
  const [step, setStep] = useState<Step>({ kind: 'password' })
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [useRecovery, setUseRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const ts = useTurnstile(import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)
  if (status === 'signed_in' && step.kind !== 'codes') return <Navigate to={loc.state?.from ?? '/'} replace />

  const finish = (token: string, user: Me) => {
    api.setToken(token)
    useAuth.getState().signedIn(user)
    navigate(loc.state?.from ?? '/', { replace: true })
  }
  const run = (fn: () => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(errMsg(err))
    } finally {
      setBusy(false)
    }
  }
  const submitPassword = run(async () => {
    const r = await api
      .post<LoginResponse>('/auth/login', { email, password, turnstileToken: ts.token })
      .finally(() => ts.required && ts.reset())
    if (r.status === 'ok') return finish(r.accessToken, r.user)
    if (r.status === 'mfa_required') return setStep({ kind: 'mfa', token: r.mfaToken })
    const s = await api.post<{ qrDataUrl: string; secret: string }>('/auth/2fa/setup', { mfaToken: r.mfaToken })
    setStep({ kind: 'setup', token: r.mfaToken, qr: s.qrDataUrl, secret: s.secret })
  })
  const submitCode = run(async () => {
    if (step.kind !== 'mfa' && step.kind !== 'setup') return
    const r = await api.post<{ accessToken: string; user: Me; recoveryCodes?: string[] }>('/auth/2fa/verify', {
      mfaToken: step.token,
      ...(useRecovery ? { recoveryCode: code } : { code }),
    })
    if (r.recoveryCodes) {
      api.setToken(r.accessToken)
      setStep({ kind: 'codes', codes: r.recoveryCodes, user: r.user })
    } else finish(r.accessToken, r.user)
  })

  return (
    <div className="grid min-h-dvh place-items-center bg-background p-4">
      <Card className="w-full max-w-sm p-6 sm:p-8">
        <div className="mb-6 flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-md bg-primary font-bold text-primary-foreground">
            D
          </span>
          <div>
            <p className="font-semibold leading-tight">DIU Admission</p>
            <p className="text-xs text-muted-foreground">Staff console</p>
          </div>
        </div>
        {error ? (
          <Alert tone="danger" className="mb-4">
            {error}
          </Alert>
        ) : null}
        {step.kind === 'password' ? (
          <form className="grid gap-4" onSubmit={submitPassword}>
            <Field label="Email">
              {(p) => (
                <Input
                  {...p}
                  id="login-email"
                  data-testid="login-email"
                  type="email"
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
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
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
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
          </form>
        ) : step.kind === 'codes' ? (
          <div className="grid gap-4" data-testid="recovery-codes">
            <Alert tone="success" title="Two-factor authentication is on">
              Save these recovery codes somewhere safe. Each works once if you lose your phone.
            </Alert>
            <ul className="grid grid-cols-2 gap-2 rounded-md bg-surface-sunken p-3 font-mono text-sm">
              {step.codes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
            <Button
              onClick={() => finish(api.accessToken!, step.user)}
              id="codes-continue"
              data-testid="codes-continue"
            >
              I've saved them — continue
            </Button>
          </div>
        ) : (
          <form className="grid gap-4" onSubmit={submitCode}>
            {step.kind === 'setup' ? (
              <div className="grid gap-3 text-sm">
                <p className="flex items-center gap-2 font-medium">
                  <ShieldCheck className="size-4 text-primary" /> Set up two-factor authentication
                </p>
                <p className="text-muted-foreground">
                  Required for your role. Scan with an authenticator app (Google Authenticator, Microsoft Authenticator,
                  1Password…), then enter the 6-digit code.
                </p>
                <img src={step.qr} alt="Authenticator QR code" className="mx-auto size-44 rounded-md bg-white p-2" />
                <p
                  className="break-all rounded bg-surface-sunken p-2 text-center font-mono text-xs"
                  data-testid="totp-secret"
                >
                  {step.secret}
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                {useRecovery
                  ? 'Enter one of your recovery codes.'
                  : 'Enter the 6-digit code from your authenticator app.'}
              </p>
            )}
            <Field label={useRecovery ? 'Recovery code' : 'Authentication code'}>
              {(p) => (
                <Input
                  {...p}
                  id="mfa-code"
                  data-testid="mfa-code"
                  autoComplete="one-time-code"
                  inputMode={useRecovery ? 'text' : 'numeric'}
                  value={code}
                  onChange={(e) => setCode(e.target.value.trim())}
                  autoFocus
                  className="font-mono tracking-widest"
                />
              )}
            </Field>
            <Button type="submit" loading={busy} id="mfa-submit" data-testid="mfa-submit">
              Verify
            </Button>
            {step.kind === 'mfa' ? (
              <Button variant="link" onClick={() => (setUseRecovery(!useRecovery), setCode(''))} id="mfa-toggle">
                {useRecovery ? 'Use authenticator code' : 'Use a recovery code'}
              </Button>
            ) : null}
          </form>
        )}
      </Card>
    </div>
  )
}
