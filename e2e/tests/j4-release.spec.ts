import { expect, test } from '@playwright/test'
import {
  authHeaders,
  CONSOLE,
  consoleLogin,
  createAdminCli,
  CANDIDATE,
  endSlotAndDueRelease,
  publishExam,
  registerAndStart,
  signUpCandidate,
  staffApi,
  uniq,
} from '../utils'

// J4 — scheduled release: result withheld → staff releases → candidate sees the result.
test('J4 release → candidate sees result', async ({ browser }) => {
  const admin = uniq('admin')
  createAdminCli(admin)
  const { api, token } = await staffApi(admin)
  const exam = await publishExam(api, token)

  const cand = await (await browser.newContext()).newPage()
  await signUpCandidate(cand)
  await registerAndStart(cand, exam.examId, exam.slotId)
  for (let i = 0; i < 5; i++) {
    await cand.getByTestId('option-0').click()
    if (i < 4) await cand.getByTestId('next').click()
  }
  await cand.getByTestId('finish').click()
  await cand.getByTestId('submit-confirm').click()
  await expect(cand.getByTestId('submitted')).toBeVisible()

  // Before release: withheld.
  await cand.goto(`${CANDIDATE}/result?exam=${exam.examId}`)
  await expect(cand.getByTestId('result-withheld')).toContainText('not published yet')

  // Staff sees the preview, then releases from the release center.
  await endSlotAndDueRelease(exam.examId)
  const staff = await (await browser.newContext()).newPage()
  await consoleLogin(staff, admin)
  await staff.goto(`${CONSOLE}/results?exam=${exam.examId}`)
  await expect(staff.getByTestId('result-row')).toHaveCount(1)
  await expect(staff.getByTestId('result-row')).toContainText('Withheld')
  await staff.goto(`${CONSOLE}/exams/${exam.examId}`)
  await staff.locator('#tab-release').click()
  await expect(staff.getByTestId('withheld-count')).toHaveText('1')
  await staff.getByTestId('release-now').click()
  await expect(staff.getByTestId('released-count')).toHaveText('1', { timeout: 10_000 })
  const report = await (
    await api.get(`/v1/exams/${exam.examId}/release/report`, { headers: authHeaders(token) })
  ).json()
  expect(report.data.sent + report.data.pending).toBe(1)

  // Candidate now sees the result.
  await cand.goto(`${CANDIDATE}/result?exam=${exam.examId}`)
  await expect(cand.getByTestId('result-percentage')).toHaveText(/\d+\.\d{2}%/)
  await expect(cand.getByTestId('result-eligibility')).toBeVisible()
})
