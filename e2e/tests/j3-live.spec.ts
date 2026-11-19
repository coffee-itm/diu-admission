import { expect, test } from '@playwright/test'
import {
  CONSOLE,
  consoleLogin,
  createAdminCli,
  publishExam,
  registerAndStart,
  signUpCandidate,
  staffApi,
  uniq,
} from '../utils'

// J3 — exam ops + live console: a violation shows up live; terminate from the console reaches the candidate.
test('J3 live console: warning, alert feed, terminate', async ({ browser }) => {
  const admin = uniq('admin')
  createAdminCli(admin)
  const { api, token } = await staffApi(admin)
  const exam = await publishExam(api, token)

  const cand = await (await browser.newContext()).newPage()
  await signUpCandidate(cand)
  await registerAndStart(cand, exam.examId, exam.slotId)

  const staff = await (await browser.newContext()).newPage()
  await consoleLogin(staff, admin)
  await staff.goto(`${CONSOLE}/live?exam=${exam.examId}`)
  await expect(staff.getByTestId('live-row')).toHaveCount(1)
  await expect(staff.getByTestId('live-row')).toContainText('Online')

  // Candidate presses a blocked shortcut → server warns → console sees the alert.
  await cand.keyboard.press('Control+c')
  await expect(cand.getByTestId('warning-modal')).toBeVisible()
  await cand.getByTestId('warning-ack').click()
  await expect(staff.getByTestId('alert-feed'))
    .toContainText('Clipboard', { timeout: 15_000 })
    .catch(async () => {
      await expect(staff.getByTestId('alert-feed')).toContainText('Blocked key', { timeout: 5000 })
    })

  // Staff sends a message, then terminates.
  await staff.getByTestId('act-warn').click()
  await staff.getByTestId('act-text').fill('Please keep your eyes on the screen')
  await staff.getByTestId('act-confirm').click()
  await expect(cand.getByTestId('warning-modal')).toContainText('Please keep your eyes on the screen')
  await cand.getByTestId('warning-ack').click()

  await staff.getByTestId('act-terminate').click()
  await staff.getByTestId('act-text').fill('Second person visible on camera')
  await staff.getByTestId('act-confirm').click()
  await expect(cand.getByTestId('exam-ended')).toContainText('Second person visible on camera', { timeout: 15_000 })
  await expect(staff.getByTestId('live-row')).toContainText('Terminated', { timeout: 15_000 })
})
