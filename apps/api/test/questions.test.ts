import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createAdmin, departmentId, http, inviteStaff, setupApp, type TestEnv } from './helpers'

let env: TestEnv
let admin: Awaited<ReturnType<typeof createAdmin>>
let member: Awaited<ReturnType<typeof inviteStaff>>
let member2: Awaited<ReturnType<typeof inviteStaff>>
let head: Awaited<ReturnType<typeof inviteStaff>>
let dean: Awaited<ReturnType<typeof inviteStaff>>
let otherHead: Awaited<ReturnType<typeof inviteStaff>>
let cse: { id: string; facultyId: string }

beforeAll(async () => {
  env = await setupApp()
  admin = await createAdmin(env)
  cse = await departmentId(env.ctx, 'CSE')
  const eee = await departmentId(env.ctx, 'EEE')
  head = await inviteStaff(env, admin.token, 'dept_head', { type: 'department', departmentId: cse.id })
  member = await inviteStaff(env, head.token, 'faculty_member', { type: 'department', departmentId: cse.id })
  member2 = await inviteStaff(env, head.token, 'faculty_member', { type: 'department', departmentId: cse.id })
  dean = await inviteStaff(env, admin.token, 'dean', { type: 'faculty', facultyId: cse.facultyId })
  otherHead = await inviteStaff(env, admin.token, 'dept_head', { type: 'department', departmentId: eee.id })
})
afterAll(async () => env.close())

const q = (departmentId: string) => ({
  sectionCode: 'MATH',
  departmentId,
  stem: 'What is 12 × 12?',
  options: [{ text: '124' }, { text: '144' }, { text: '154' }, { text: '134' }],
  correctIndex: 1,
  difficulty: 'easy',
  explanation: '12 × 12 = 144',
  tags: ['arithmetic'],
})

describe('question workflow (R-016)', () => {
  it('faculty member → dept head → dean approval, every transition recorded', async () => {
    const h = http(env.app, { client: 'console' })
    const created = await h.post('/v1/questions', q(cse.id), member.token)
    expect(created.status).toBe(201)
    const id = created.body.data.id
    expect(created.body.data.status).toBe('draft')
    expect(created.body.data.options[1].isCorrect).toBe(true)

    // Not yet submitted: reviewers can't act.
    expect((await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, head.token)).body.error.code).toBe(
      'INVALID_TRANSITION',
    )
    expect((await h.post(`/v1/questions/${id}/submit`, {}, member2.token)).status).toBe(403)
    expect((await h.post(`/v1/questions/${id}/submit`, {}, member.token)).body.data.to).toBe('submitted')
    // Author can't edit once submitted.
    expect((await h.patch(`/v1/questions/${id}`, { stem: 'Changed stem here' }, member.token)).body.error.code).toBe(
      'INVALID_TRANSITION',
    )
    // Head of another department can't review it; a faculty member can't either.
    expect((await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, otherHead.token)).status).toBe(403)
    expect((await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, member2.token)).status).toBe(403)
    // Head can't give final approval.
    expect((await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, head.token)).body.data.to).toBe(
      'dept_approved',
    )
    expect((await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, head.token)).status).toBe(403)
    expect((await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, dean.token)).body.data.to).toBe(
      'approved',
    )

    const detail = await h.get(`/v1/questions/${id}`, member.token)
    expect(detail.body.data.reviews.map((r: { decision: string }) => r.decision)).toEqual([
      'submit',
      'approve',
      'approve',
    ])
  })

  it('changes requested goes back to the author; comment required', async () => {
    const h = http(env.app, { client: 'console' })
    const id = (
      await h.post(
        '/v1/questions',
        {
          ...q(cse.id),
          stem: 'What is 9 × 9?',
          options: [{ text: '81' }, { text: '72' }, { text: '91' }, { text: '99' }],
          correctIndex: 0,
        },
        member.token,
      )
    ).body.data.id
    await h.post(`/v1/questions/${id}/submit`, {}, member.token)
    expect(
      (await h.post(`/v1/questions/${id}/review`, { decision: 'changes_requested', comment: '' }, head.token)).status,
    ).toBe(400)
    expect(
      (
        await h.post(
          `/v1/questions/${id}/review`,
          { decision: 'changes_requested', comment: 'Add units please' },
          head.token,
        )
      ).body.data.to,
    ).toBe('changes_requested')
    expect((await h.patch(`/v1/questions/${id}`, { stem: 'What is 9 × 9 (in units)?' }, member.token)).status).toBe(200)
    expect((await h.post(`/v1/questions/${id}/submit`, {}, member.token)).body.data.to).toBe('submitted')
    expect(
      (
        await h.post(
          `/v1/questions/${id}/review`,
          { decision: 'reject', comment: 'Duplicate of an existing item' },
          head.token,
        )
      ).body.data.to,
    ).toBe('rejected')
  })

  it('approved questions are immutable; editing creates a new version that retires the old one on approval', async () => {
    const h = http(env.app, { client: 'console' })
    const id = (
      await h.post(
        '/v1/questions',
        {
          ...q(cse.id),
          stem: 'What is 7 × 8?',
          options: [{ text: '56' }, { text: '54' }, { text: '64' }, { text: '48' }],
          correctIndex: 0,
        },
        member.token,
      )
    ).body.data.id
    await h.post(`/v1/questions/${id}/submit`, {}, member.token)
    await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, head.token)
    await h.post(`/v1/questions/${id}/review`, { decision: 'approve' }, dean.token)
    expect((await h.patch(`/v1/questions/${id}`, { stem: 'Tampered stem' }, member.token)).body.error.code).toBe(
      'INVALID_TRANSITION',
    )
    const v2 = await h.post(`/v1/questions/${id}/new-version`, {}, member.token)
    expect(v2.status).toBe(201)
    const v2id = v2.body.data.id
    await h.patch(`/v1/questions/${v2id}`, { stem: 'What is 7 × 8 (product)?' }, member.token)
    await h.post(`/v1/questions/${v2id}/submit`, {}, member.token)
    await h.post(`/v1/questions/${v2id}/review`, { decision: 'approve' }, head.token)
    // Old version still usable until the new one is approved.
    expect((await h.get(`/v1/questions/${id}`, admin.token)).body.data.status).toBe('approved')
    await h.post(`/v1/questions/${v2id}/review`, { decision: 'approve' }, dean.token)
    expect((await h.get(`/v1/questions/${id}`, admin.token)).body.data.status).toBe('retired')
    expect((await h.get(`/v1/questions/${v2id}`, admin.token)).body.data.version).toBe(2)
  })

  it('scoped lists: faculty member sees own questions only, other dept head sees none of CSE', async () => {
    const h = http(env.app, { client: 'console' })
    const mine = await h.get('/v1/questions?limit=100', member.token)
    expect(mine.body.data.every((x: { authorId: string }) => x.authorId === member.id)).toBe(true)
    const other = await h.get('/v1/questions?limit=100', otherHead.token)
    expect(other.body.data.every((x: { departmentId: string }) => x.departmentId !== cse.id)).toBe(true)
    const queue = await h.get('/v1/review-queue', head.token)
    expect(queue.status).toBe(200)
    expect((await h.get('/v1/review-queue', member.token)).status).toBe(403)
  })

  it('CSV import: dry-run report, then import as drafts', async () => {
    const csv = [
      'section,department,difficulty,stem,option_a,option_b,option_c,option_d,correct,explanation,tags',
      'MATH,CSE,easy,What is 3 + 4?,6,7,8,9,b,Simple,addition;easy',
      'LOGIC,CSE,medium,Next: 2 4 8 16 ?,24,30,32,36,c,,series',
      'NOPE,CSE,easy,Bad row,1,2,3,4,a,,',
      'MATH,EEE,easy,Other department row,1,2,3,4,a,,',
    ].join('\n')
    const dry = await env.app.inject({
      method: 'POST',
      url: '/v1/questions/import?dryRun=true',
      payload: csv,
      headers: { 'content-type': 'text/csv', authorization: `Bearer ${member.token}`, 'x-client': 'console' },
    })
    expect(dry.json().data).toMatchObject({ dryRun: true, total: 4, valid: 2, imported: 0 })
    expect(dry.json().data.errors.map((e: { row: number }) => e.row)).toEqual([4, 5])
    const real = await env.app.inject({
      method: 'POST',
      url: '/v1/questions/import?dryRun=false',
      payload: csv,
      headers: { 'content-type': 'text/csv', authorization: `Bearer ${member.token}`, 'x-client': 'console' },
    })
    expect(real.json().data.imported).toBe(2)
  })
})
