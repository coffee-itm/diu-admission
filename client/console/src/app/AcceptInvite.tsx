import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Field, Input, Skeleton } from '@diu/ui'
import { api } from '../lib/api'
import { ROLE_LABEL } from '../lib/format'
import { errMsg } from './common'

export function AcceptInvite() {
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const inv = useQuery({
    queryKey: ['invite', token],
    queryFn: () => api.get<{ email: string; name: string; role: string }>(`/invitations/${token}`),
    retry: false,
    enabled: !!token,
  })
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <div className="grid min-h-dvh place-items-center p-4">
      <Card className="w-full max-w-sm p-6 sm:p-8">
        <h1 className="text-lg font-semibold">Accept your invitation</h1>
        {!token ? (
          <Alert className="mt-4" tone="danger">
            This invitation link is incomplete. Open the link from your invitation email.
          </Alert>
        ) : inv.isLoading ? (
          <Skeleton className="mt-4 h-32" />
        ) : inv.error ? (
          <Alert className="mt-4" tone="danger">
            {errMsg(inv.error)}
          </Alert>
        ) : done ? (
          <div className="mt-4 grid gap-4">
            <Alert tone="success">Your account is ready. Sign in to finish setting up two-factor authentication.</Alert>
            <Button asChild>
              <Link to="/login" id="invite-login">
                Sign in
              </Link>
            </Button>
          </div>
        ) : (
          <form
            className="mt-4 grid gap-4"
            onSubmit={async (e) => {
              e.preventDefault()
              setBusy(true)
              setError(null)
              try {
                await api.post(`/invitations/${token}/accept`, { password, ...(name ? { name } : {}) })
                setDone(true)
              } catch (err) {
                setError(errMsg(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            <p className="text-sm text-muted-foreground">
              {inv.data!.email} · <strong className="text-foreground">{ROLE_LABEL[inv.data!.role]}</strong>
            </p>
            {error ? <Alert tone="danger">{error}</Alert> : null}
            <Field label="Your name">
              {(p) => (
                <Input
                  {...p}
                  id="invite-name"
                  placeholder={inv.data!.name}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
            <Field label="Choose a password" hint="At least 10 characters; a passphrase works well.">
              {(p) => (
                <Input
                  {...p}
                  id="invite-password"
                  data-testid="invite-password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              )}
            </Field>
            <Button type="submit" loading={busy} id="invite-submit" data-testid="invite-submit">
              Create account
            </Button>
          </form>
        )}
      </Card>
    </div>
  )
}
