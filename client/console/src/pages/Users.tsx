import { useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal, UserPlus } from 'lucide-react'
import type { UserRow } from '@diu/schemas'
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Dialog,
  DialogContent,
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
  toast,
} from '@diu/ui'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { ago, ROLE_LABEL } from '../lib/format'
import { ErrorBox, errMsg, StatusBadge } from '../app/common'
import { useOrgTree } from './Questions'

export function Users() {
  const qc = useQueryClient()
  const me = useAuth((s) => s.user)
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const list = useQuery({
    queryKey: ['users', search],
    queryFn: () => api.getEnvelope<UserRow[]>(`/users${search ? `?q=${encodeURIComponent(search)}` : ''}`),
  })
  const invites = useQuery({
    queryKey: ['invitations'],
    queryFn: () =>
      api.get<Array<{ id: string; email: string; name: string; role: string; expiresAt: string }>>('/invitations'),
  })
  const tree = useOrgTree()
  const facultyName = (id: string | null) => tree.data?.find((f) => f.id === id)?.code
  const deptName = (id: string | null) => tree.data?.flatMap((f) => f.departments).find((d) => d.id === id)?.code
  const act = useMutation({
    mutationFn: ({ id, a }: { id: string; a: string }) => api.post(`/users/${id}/${a}`),
    onSuccess: () => (toast.success('Done'), void qc.invalidateQueries({ queryKey: ['users'] })),
    onError: (e) => toast.error(errMsg(e)),
  })
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/invitations/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['invitations'] }),
  })
  const roles = (list.data?.meta?.assignableRoles as string[] | undefined) ?? []
  return (
    <div>
      <PageHeader
        title="Users & invitations"
        description="Staff are invited by a higher role; the role and scope are fixed by the inviter."
        actions={
          roles.length ? (
            <Button onClick={() => setParams({ invite: '1' })} id="invite-open" data-testid="invite-open">
              <UserPlus /> Invite staff
            </Button>
          ) : null
        }
      />
      <Card>
        <div className="border-b border-border p-3">
          <Input
            placeholder="Search name or email…"
            className="w-full sm:w-72"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            id="user-search"
            aria-label="Search"
          />
        </div>
        {list.isLoading ? (
          <Skeleton className="m-4 h-40" />
        ) : list.error ? (
          <div className="p-4">
            <ErrorBox error={list.error} retry={list.refetch} />
          </div>
        ) : (
          <ResponsiveTable
            caption="Staff"
            empty="No staff match"
            rows={list.data!.data}
            rowKey={(u) => u.id}
            rowProps={() => ({ 'data-testid': 'user-row' })}
            columns={[
              {
                key: 'name',
                header: 'Name',
                cell: (u) => (
                  <>
                    <p className="font-medium">{u.name}</p>
                    <p className="break-all text-xs font-normal text-muted-foreground">{u.email}</p>
                  </>
                ),
              },
              { key: 'role', header: 'Role', cell: (u) => ROLE_LABEL[u.role] },
              {
                key: 'scope',
                header: 'Scope',
                className: 'text-muted-foreground',
                cell: (u) => {
                  const s = u.scopes[0]
                  return !s
                    ? '—'
                    : s.type === 'university'
                      ? 'University'
                      : s.type === 'faculty'
                        ? facultyName(s.facultyId)
                        : `${facultyName(s.facultyId) ?? ''} / ${deptName(s.departmentId) ?? ''}`
                },
              },
              {
                key: 'totp',
                header: '2FA',
                cell: (u) => (u.totpEnabled ? <Badge tone="success">On</Badge> : <Badge>Off</Badge>),
              },
              {
                key: 'status',
                header: 'Status',
                cell: (u) => <StatusBadge value={u.status === 'active' ? 'active' : 'disabled'} />,
              },
              {
                key: 'last',
                header: 'Last sign-in',
                className: 'text-muted-foreground',
                cell: (u) => ago(u.lastLoginAt),
              },
              {
                key: 'actions',
                header: <span className="sr-only">Actions</span>,
                cell: (u) =>
                  u.id !== me?.id && u.role !== 'admin' ? (
                    <Select
                      className="h-11 w-full text-sm sm:h-8 sm:w-auto sm:text-xs"
                      value=""
                      aria-label="Actions"
                      onChange={(e) => e.target.value && act.mutate({ id: u.id, a: e.target.value })}
                    >
                      <option value="">Actions…</option>
                      {u.status === 'active' ? (
                        <option value="disable">Disable</option>
                      ) : (
                        <option value="enable">Enable</option>
                      )}
                      <option value="reset-2fa">Reset 2FA</option>
                      <option value="force-logout">Force sign-out</option>
                    </Select>
                  ) : (
                    <MoreHorizontal className="size-4 text-muted-foreground opacity-30" />
                  ),
              },
            ]}
          />
        )}
      </Card>
      {invites.data?.length ? (
        <Card className="mt-6">
          <CardHeader title="Pending invitations" />
          <Table label="Pending invitations">
            <THead>
              <TR>
                <TH>Email</TH>
                <TH>Role</TH>
                <TH>Expires</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {invites.data.map((i) => (
                <TR key={i.id}>
                  <TD>
                    {i.name} · {i.email}
                  </TD>
                  <TD>{ROLE_LABEL[i.role]}</TD>
                  <TD>{ago(i.expiresAt)}</TD>
                  <TD>
                    <Button size="sm" variant="ghost" onClick={() => revoke.mutate(i.id)}>
                      Revoke
                    </Button>
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </Card>
      ) : null}
      <InviteDialog open={params.get('invite') === '1'} onClose={() => setParams({})} roles={roles} />
    </div>
  )
}

function InviteDialog({ open, onClose, roles }: { open: boolean; onClose: () => void; roles: string[] }) {
  const qc = useQueryClient()
  const me = useAuth((s) => s.user)
  const tree = useOrgTree()
  const [f, setF] = useState({
    email: '',
    name: '',
    role: '',
    scopeType: 'department',
    facultyId: '',
    departmentId: '',
  })
  const [error, setError] = useState<string | null>(null)
  const role = f.role || roles.at(-1) || ''
  const myFaculty = me?.scopes.find((s) => s.facultyId)?.facultyId
  const myDept = me?.scopes.find((s) => s.departmentId)?.departmentId
  const scopeType = role === 'dean' ? (f.scopeType === 'university' ? 'university' : 'faculty') : 'department'
  const faculties = (tree.data ?? []).filter(
    (x) => me?.role === 'admin' || me?.scopes.some((s) => s.type === 'university') || x.id === myFaculty,
  )
  const depts = faculties
    .flatMap((x) => x.departments.map((d) => ({ ...d, faculty: x.code })))
    .filter((d) => me?.role !== 'dept_head' || d.id === myDept)
  const m = useMutation({
    mutationFn: () =>
      api.post('/invitations', {
        email: f.email,
        name: f.name,
        role,
        scope: {
          type: scopeType,
          facultyId: scopeType === 'faculty' ? f.facultyId : null,
          departmentId: scopeType === 'department' ? f.departmentId || myDept : null,
        },
      }),
    onSuccess: () => (
      toast.success('Invitation sent'),
      void qc.invalidateQueries({ queryKey: ['invitations'] }),
      onClose(),
      setF({ ...f, email: '', name: '' })
    ),
    onError: (e) => setError(errMsg(e)),
  })
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title="Invite staff" description="They'll get a single-use link valid for 72 hours.">
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), setError(null), m.mutate())}>
          {error ? <Alert tone="danger">{error}</Alert> : null}
          <Field label="Full name">
            {(p) => (
              <Input
                {...p}
                id="inv-name"
                data-testid="inv-name"
                required
                value={f.name}
                onChange={(e) => setF({ ...f, name: e.target.value })}
              />
            )}
          </Field>
          <Field label="Email">
            {(p) => (
              <Input
                {...p}
                id="inv-email"
                data-testid="inv-email"
                type="email"
                required
                value={f.email}
                onChange={(e) => setF({ ...f, email: e.target.value })}
              />
            )}
          </Field>
          <Field label="Role">
            {(p) => (
              <Select
                {...p}
                id="inv-role"
                data-testid="inv-role"
                value={role}
                onChange={(e) => setF({ ...f, role: e.target.value })}
              >
                {roles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABEL[r]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          {role === 'dean' ? (
            <Field label="Dean scope">
              {(p) => (
                <Select
                  {...p}
                  id="inv-scope-type"
                  value={scopeType}
                  onChange={(e) => setF({ ...f, scopeType: e.target.value })}
                >
                  {me?.role === 'admin' ? <option value="university">Whole university (runs the exam)</option> : null}
                  <option value="faculty">One faculty</option>
                </Select>
              )}
            </Field>
          ) : null}
          {scopeType === 'faculty' ? (
            <Field label="Faculty">
              {(p) => (
                <Select
                  {...p}
                  id="inv-faculty"
                  required
                  value={f.facultyId}
                  onChange={(e) => setF({ ...f, facultyId: e.target.value })}
                >
                  <option value="">Choose…</option>
                  {faculties.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.code} — {x.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          {scopeType === 'department' ? (
            <Field label="Department">
              {(p) => (
                <Select
                  {...p}
                  id="inv-department"
                  data-testid="inv-department"
                  required
                  value={f.departmentId || (me?.role === 'dept_head' ? (myDept ?? '') : '')}
                  onChange={(e) => setF({ ...f, departmentId: e.target.value })}
                >
                  <option value="">Choose…</option>
                  {depts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.faculty} / {d.code} — {d.name}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          ) : null}
          <Button type="submit" loading={m.isPending} id="inv-send" data-testid="inv-send">
            Send invitation
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
