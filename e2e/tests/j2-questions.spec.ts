import { expect, test } from '@playwright/test'
import {
  authHeaders,
  CONSOLE,
  consoleLink,
  consoleLogin,
  createAdminCli,
  mailLink,
  PASSWORD,
  sql,
  staffApi,
  uniq,
} from '../utils'

// J2 — question workflow: faculty member writes → department head approves → dean gives final approval (UI).
test('J2 faculty → head → dean approval', async ({ browser }) => {
  const admin = uniq('admin')
  createAdminCli(admin)
  const { api, token } = await staffApi(admin)
  const [cse] = await sql<
    { id: string; faculty_id: string }[]
  >`select id, faculty_id from app.departments where code = 'CSE'`
  const invite = async (role: string, scope: Record<string, unknown>) => {
    const email = uniq(role)
    const r = await api.post('/v1/invitations', {
      headers: authHeaders(token),
      data: { email, name: `E2E ${role}`, role, scope },
    })
    expect(r.ok(), await r.text()).toBeTruthy()
    return email
  }
  const headEmail = await invite('dept_head', { type: 'department', departmentId: cse!.id })
  const deanEmail = await invite('dean', { type: 'faculty', facultyId: cse!.faculty_id })
  const memberEmail = await invite('faculty_member', { type: 'department', departmentId: cse!.id })

  // Accept the member invite through the real emailed link.
  const p = await browser.newPage()
  await p.goto(consoleLink(await mailLink(memberEmail)))
  await p.getByTestId('invite-password').fill(PASSWORD)
  await p.getByTestId('invite-submit').click()
  await expect(p.getByText('Your account is ready')).toBeVisible()
  for (const e of [headEmail, deanEmail]) {
    const pg = await browser.newPage()
    await pg.goto(consoleLink(await mailLink(e)))
    await pg.getByTestId('invite-password').fill(PASSWORD)
    await pg.getByTestId('invite-submit').click()
    await expect(pg.getByText('Your account is ready')).toBeVisible()
    await pg.close()
  }

  // Faculty member writes and submits (2FA optional → straight in).
  await p.goto(`${CONSOLE}/login`)
  await p.getByTestId('login-email').fill(memberEmail)
  await p.getByTestId('login-password').fill(PASSWORD)
  await p.getByTestId('login-submit').click()
  await expect(p.getByTestId('sign-out')).toBeVisible()
  await p.goto(`${CONSOLE}/questions/new`)
  const stem = `E2E: what is 17 + 25? ${Date.now()}`
  await p.getByTestId('qe-stem').fill(stem)
  for (const [i, v] of ['42', '41', '43', '52'].entries()) await p.getByTestId(`qe-option-${i}`).fill(v)
  await p.locator('#qe-department').selectOption(cse!.id)
  await p.getByTestId('qe-submit').click()
  await expect(p.getByText('Submitted', { exact: true })).toBeVisible()

  // Department head approves from the review queue.
  const head = await browser.newPage()
  await consoleLogin(head, headEmail)
  await head.goto(`${CONSOLE}/reviews`)
  await head.getByTestId('rq-row').filter({ hasText: stem }).click()
  await head.getByTestId('review-approve').click()
  await expect(head.getByText('Dept approved').first()).toBeVisible()

  // Dean gives final approval.
  const dean = await browser.newPage()
  await consoleLogin(dean, deanEmail)
  await dean.goto(`${CONSOLE}/reviews`)
  await dean.getByTestId('rq-row').filter({ hasText: stem }).click()
  await dean.getByTestId('review-approve').click()
  await expect(dean.getByText('Approved', { exact: true }).first()).toBeVisible()
  await expect(dean.getByText('Dept approved → Approved', { exact: false })).toBeVisible()
})
