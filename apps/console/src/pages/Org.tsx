import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus } from 'lucide-react'
import { Badge, Button, Card, CardBody, CardHeader, Field, Input, PageHeader, Select, Skeleton, toast } from '@diu/ui'
import { api } from '../lib/api'
import { useCan } from '../lib/auth'
import { ErrorBox, errMsg } from '../app/common'

type Tree = Array<{
  id: string
  code: string
  name: string
  departments: Array<{
    id: string
    code: string
    name: string
    programs: Array<{ id: string; code: string; name: string; active: boolean }>
  }>
}>

export function usePrograms() {
  const q = useQuery({ queryKey: ['org-tree'], queryFn: () => api.get<Tree>('/org/tree'), staleTime: 300_000 })
  return q.data?.flatMap((f) => f.departments.flatMap((d) => d.programs))
}

export function Org() {
  const can = useCan()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['org-tree'], queryFn: () => api.get<Tree>('/org/tree') })
  const [kind, setKind] = useState<'faculties' | 'departments' | 'programs'>('programs')
  const [form, setForm] = useState({ code: '', name: '', parent: '' })
  const add = useMutation({
    mutationFn: () =>
      api.post(`/${kind}`, {
        code: form.code,
        name: form.name,
        ...(kind === 'departments'
          ? { facultyId: form.parent }
          : kind === 'programs'
            ? { departmentId: form.parent }
            : {}),
      }),
    onSuccess: () => (
      toast.success('Added'),
      setForm({ code: '', name: '', parent: '' }),
      void qc.invalidateQueries({ queryKey: ['org-tree'] })
    ),
    onError: (e) => toast.error(errMsg(e)),
  })
  const toggle = useMutation({
    mutationFn: (p: { id: string; active: boolean }) => api.patch(`/programs/${p.id}`, { active: p.active }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['org-tree'] }),
  })
  const parents =
    kind === 'departments'
      ? (q.data ?? []).map((f) => ({ id: f.id, label: `${f.code} — ${f.name}` }))
      : (q.data ?? []).flatMap((f) =>
          f.departments.map((d) => ({ id: d.id, label: `${f.code} / ${d.code} — ${d.name}` })),
        )
  return (
    <div>
      <PageHeader
        title="Org units"
        description="Faculty → Department → Program. Candidates choose a program at sign-up."
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        {q.isLoading ? (
          <Skeleton className="h-96" />
        ) : q.error ? (
          <ErrorBox error={q.error} retry={q.refetch} />
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-4">
            {q.data!.map((f) => (
              <Card key={f.id}>
                <CardHeader title={f.name} description={f.code} />
                <CardBody className="grid gap-3">
                  {f.departments.map((d) => (
                    <div key={d.id} className="rounded-md border border-border p-3">
                      <p className="text-sm font-medium">
                        {d.name} <span className="text-muted-foreground">({d.code})</span>
                      </p>
                      <ul className="mt-2 flex flex-wrap gap-2">
                        {d.programs.map((p) => (
                          <li key={p.id} className="min-w-0 max-w-full">
                            <button
                              className="max-w-full text-left"
                              disabled={!can('org.manage')}
                              onClick={() => toggle.mutate({ id: p.id, active: !p.active })}
                              title={p.active ? 'Click to deactivate' : 'Click to activate'}
                            >
                              <Badge tone={p.active ? 'primary' : 'neutral'} className="max-w-full whitespace-normal">
                                {p.code} · {p.name}
                                {p.active ? '' : ' (inactive)'}
                              </Badge>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </CardBody>
              </Card>
            ))}
          </div>
        )}
        {can('org.manage') ? (
          <Card className="self-start">
            <CardHeader title="Add" />
            <CardBody>
              <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), add.mutate())}>
                <Field label="Type">
                  {(p) => (
                    <Select
                      {...p}
                      id="org-kind"
                      value={kind}
                      onChange={(e) => (setKind(e.target.value as typeof kind), setForm({ ...form, parent: '' }))}
                    >
                      <option value="faculties">Faculty</option>
                      <option value="departments">Department</option>
                      <option value="programs">Program</option>
                    </Select>
                  )}
                </Field>
                {kind !== 'faculties' ? (
                  <Field label={kind === 'departments' ? 'Faculty' : 'Department'}>
                    {(p) => (
                      <Select
                        {...p}
                        id="org-parent"
                        value={form.parent}
                        onChange={(e) => setForm({ ...form, parent: e.target.value })}
                        required
                      >
                        <option value="">Choose…</option>
                        {parents.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.label}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                ) : null}
                <Field label="Code">
                  {(p) => (
                    <Input
                      {...p}
                      id="org-code"
                      value={form.code}
                      onChange={(e) => setForm({ ...form, code: e.target.value })}
                      required
                    />
                  )}
                </Field>
                <Field label="Name">
                  {(p) => (
                    <Input
                      {...p}
                      id="org-name"
                      value={form.name}
                      onChange={(e) => setForm({ ...form, name: e.target.value })}
                      required
                    />
                  )}
                </Field>
                <Button type="submit" loading={add.isPending} id="org-add">
                  <Plus /> Add
                </Button>
              </form>
            </CardBody>
          </Card>
        ) : null}
      </div>
    </div>
  )
}
