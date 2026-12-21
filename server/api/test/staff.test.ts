import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { authenticator } from 'otplib'
import { createAdmin, departmentId, http, inviteStaff, secretByEmail, setupApp, STRONG, type TestEnv } from './helpers'

let env: TestEnv
let admin: Awaited<ReturnType<typeof createAdmin>>
beforeAll(async () => {
  env = await setupApp()
  admin = await createAdmin(env)
})
afterAll(async () => env.close())

describe('staff accounts, 2FA and scope (R-011)', () => {
  it('mandatory 2FA: admin gets mfa_setup_required, then mfa_required with TOTP or a recovery code', async () => {
    const h = http(env.app, { client: 'console' })
    const r = await h.post('/v1/auth/login', { email: admin.email, password: STRONG })
    expect(r.body.data.status).toBe('mfa_required')
    expect((await h.post('/v1/auth/2fa/verify', { mfaToken: r.body.data.mfaToken, code: '000000' })).status).toBe(400)
    const ok = await h.post('/v1/auth/2fa/verify', {
      mfaToken: r.body.data.mfaToken,
      code: authenticator.generate(secretByEmail.get(admin.email)!),
    })
    expect(ok.status).toBe(200)
    expect(ok.cookies.find((c) => c.name === 'rt_console')).toMatchObject({
      secure: true,
      httpOnly: true,
      sameSite: 'Strict',
    })
    expect(ok.cookies.find((c) => c.name === 'rt_console')).not.toHaveProperty('domain')
    expect(admin.recoveryCodes).toHaveLength(10)
    const r2 = await h.post('/v1/auth/login', { email: admin.email, password: STRONG })
    const rc = await h.post('/v1/auth/2fa/verify', {
      mfaToken: r2.body.data.mfaToken,
      recoveryCode: admin.recoveryCodes![0],
    })
    expect(rc.status).toBe(200)
    const r3 = await h.post('/v1/auth/login', { email: admin.email, password: STRONG })
    expect(
      (await h.post('/v1/auth/2fa/verify', { mfaToken: r3.body.data.mfaToken, recoveryCode: admin.recoveryCodes![0] }))
        .status,
    ).toBe(400)
  })

  it('invite → accept → login with 2FA; Faculty Member 2FA is optional', async () => {
    const cse = await departmentId(env.ctx, 'CSE')
    const head = await inviteStaff(env, admin.token, 'dept_head', { type: 'department', departmentId: cse.id })
    const me = await head.h.get('/v1/me', head.token)
    expect(me.body.data).toMatchObject({
      role: 'dept_head',
      totpEnabled: true,
      scopes: [{ type: 'department', departmentId: cse.id, facultyId: cse.facultyId }],
    })
    const member = await inviteStaff(env, head.token, 'faculty_member', { type: 'department', departmentId: cse.id })
    const meM = await member.h.get('/v1/me', member.token)
    expect(meM.body.data.totpEnabled).toBe(false)
  })

  it('scope rules: a Dept Head cannot invite a Dean or into another department', async () => {
    const cse = await departmentId(env.ctx, 'CSE')
    const eee = await departmentId(env.ctx, 'EEE')
    const head = await inviteStaff(env, admin.token, 'dept_head', { type: 'department', departmentId: cse.id })
    const h = http(env.app, { client: 'console' })
    expect(
      (
        await h.post(
          '/v1/invitations',
          { email: 'x1@example.test', name: 'Xy', role: 'dean', scope: { type: 'faculty', facultyId: cse.facultyId } },
          head.token,
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await h.post(
          '/v1/invitations',
          {
            email: 'x2@example.test',
            name: 'Xy',
            role: 'faculty_member',
            scope: { type: 'department', departmentId: eee.id },
          },
          head.token,
        )
      ).status,
    ).toBe(403)
    // Faculty-scoped dean: own faculty only.
    const dean = await inviteStaff(env, admin.token, 'dean', { type: 'faculty', facultyId: cse.facultyId })
    expect(
      (
        await h.post(
          '/v1/invitations',
          {
            email: 'x3@example.test',
            name: 'Xy',
            role: 'dept_head',
            scope: { type: 'department', departmentId: eee.id },
          },
          dean.token,
        )
      ).status,
    ).toBe(403)
    expect(
      (
        await h.post(
          '/v1/invitations',
          {
            email: 'x4@example.test',
            name: 'Xy',
            role: 'dept_head',
            scope: { type: 'department', departmentId: cse.id },
          },
          dean.token,
        )
      ).status,
    ).toBe(201)
    // Users list is scoped.
    const list = await h.get('/v1/users', head.token)
    expect(list.status).toBe(200)
    expect(
      list.body.data.every((u: { scopes: Array<{ departmentId: string }> }) => u.scopes[0]?.departmentId === cse.id),
    ).toBe(true)
  })

  it('disable revokes access; staff writes are audited', async () => {
    const cse = await departmentId(env.ctx, 'CSE')
    const m = await inviteStaff(env, admin.token, 'faculty_member', { type: 'department', departmentId: cse.id })
    const h = http(env.app, { client: 'console' })
    expect((await h.post(`/v1/users/${m.id}/disable`, {}, admin.token)).status).toBe(200)
    expect((await m.h.get('/v1/me', m.token)).status).toBe(401)
    const audit = await h.get(`/v1/audit?entity=user&entityId=${m.id}`, admin.token)
    expect(audit.body.data.map((a: { action: string }) => a.action)).toContain('user.disable')
    expect((await h.get('/v1/audit/verify', admin.token)).body.data.ok).toBe(true)
  })

  it('org: public program list, admin-only management', async () => {
    const h = http(env.app)
    const pub = await h.get('/v1/programs/public')
    expect(pub.body.data.length).toBeGreaterThanOrEqual(13)
    const cse = await departmentId(env.ctx, 'CSE')
    const member = await inviteStaff(env, admin.token, 'faculty_member', { type: 'department', departmentId: cse.id })
    const c = http(env.app, { client: 'console' })
    expect(
      (await c.post('/v1/programs', { code: 'NEWP', name: 'New Program', departmentId: cse.id }, member.token)).status,
    ).toBe(403)
    expect(
      (await c.post('/v1/programs', { code: 'NEWP', name: 'New Program', departmentId: cse.id }, admin.token)).status,
    ).toBe(201)
    expect(
      (await c.post('/v1/programs', { code: 'NEWP', name: 'Dup', departmentId: cse.id }, admin.token)).status,
    ).toBe(409)
  })
})
