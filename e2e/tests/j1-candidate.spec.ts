import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import {
  CANDIDATE,
  createAdminCli,
  PASSWORD,
  publishExam,
  registerAndStart,
  signUpCandidate,
  staffApi,
  uniq,
} from '../utils'

// J1 — candidate journey: sign-up → verify → dashboard → register slot → pre-check → full exam → submitted.
test.describe('J1 candidate', () => {
  let exam: { examId: string; slotId: string }
  test.beforeAll(async () => {
    const admin = uniq('admin')
    createAdminCli(admin)
    const { api, token } = await staffApi(admin)
    exam = await publishExam(api, token)
  })

  // R-067: the guided sign-up. Never POSTs, so it costs no register rate limit.
  test('guided sign-up validates each step, Back keeps values, review hides the password', async ({ page }) => {
    const critical = async () =>
      (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.filter(
        (v) => v.impact === 'critical',
      )
    const step = page.getByTestId('su-step')
    await page.goto(`${CANDIDATE}/signup`)
    await expect(step).toHaveText('Step 1 of 3: Account')
    expect(await critical()).toEqual([])
    await page.getByTestId('su-name').fill('Rahima Khatun')
    await page.getByTestId('su-email').fill('rahima@e2e.test')
    await page.getByTestId('su-phone').fill('01712345678')
    await page.getByTestId('su-password').fill('short')
    await page.getByTestId('su-next').click()
    // Blocked on step 1: the password is flagged, focused, and nothing else changed.
    await expect(step).toHaveText('Step 1 of 3: Account')
    await expect(page.getByTestId('su-password')).toHaveAttribute('aria-invalid', 'true')
    await expect(page.getByTestId('su-password')).toBeFocused()
    await page.getByTestId('su-password').fill(PASSWORD)
    await page.getByTestId('su-next').click()
    await expect(step).toHaveText('Step 2 of 3: Academics')
    await expect(step).toBeFocused()
    expect(await critical()).toEqual([])
    // Only the active step is rendered.
    await expect(page.getByTestId('su-name')).toHaveCount(0)
    await page.getByTestId('su-ssc').fill('6')
    await page.getByTestId('su-hsc').fill('4.83')
    await page.getByTestId('su-next').click()
    await expect(page.getByTestId('su-ssc')).toHaveAttribute('aria-invalid', 'true')
    await page.getByTestId('su-ssc').fill('5')
    await page.getByTestId('su-next').click()
    await expect(step).toHaveText('Step 3 of 3: Program')
    await expect(page.getByTestId('su-submit')).toBeVisible()
    expect(await critical()).toEqual([])
    // Submitting without a program stays on step 3.
    await page.getByTestId('su-submit').click()
    await expect(page.getByTestId('su-program')).toHaveAttribute('aria-invalid', 'true')
    const review = page.getByRole('region', { name: 'Review your details' })
    await expect(review).toContainText('Rahima Khatun')
    await expect(review).toContainText('rahima@e2e.test')
    await expect(review).not.toContainText(PASSWORD)
    // Back keeps everything that was entered.
    await page.getByTestId('su-back').click()
    await expect(step).toHaveText('Step 2 of 3: Academics')
    await expect(page.getByTestId('su-ssc')).toHaveValue('5')
    await expect(page.getByTestId('su-hsc')).toHaveValue('4.83')
    await page.getByTestId('su-back').click()
    await expect(page.getByTestId('su-name')).toHaveValue('Rahima Khatun')
    await expect(page.getByTestId('su-email')).toHaveValue('rahima@e2e.test')
    await expect(page.getByTestId('su-password')).toHaveValue(PASSWORD)
  })

  test('sign up, take the full exam and submit', async ({ page }) => {
    await signUpCandidate(page)
    expect(
      (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations.filter(
        (v) => v.impact === 'critical',
      ),
    ).toEqual([])
    await registerAndStart(page, exam.examId, exam.slotId)

    await expect(page.getByTestId('watermark')).toBeAttached()
    await expect(page.getByTestId('timer')).toHaveText(/\d+:\d{2}/)
    // No horizontal scroll at this viewport.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)

    for (let i = 0; i < 5; i++) {
      await expect(page.getByTestId('q-position')).toHaveText(`Question ${i + 1} of 5`)
      if (i === 2) {
        await page.getByTestId('flag').click() // flag and skip
      } else if (i === 1) {
        await page.keyboard.press('2') // keyboard answering
        await expect(page.getByTestId('option-1')).toHaveAttribute('aria-checked', 'true')
      } else {
        await page.getByTestId('option-0').click()
        await expect(page.getByTestId('option-0')).toHaveAttribute('aria-checked', 'true')
      }
      if (i < 4) await page.getByTestId('next').click()
    }
    await page.getByTestId('finish').click()
    const summary = page.getByTestId('submit-summary')
    await expect(summary).toContainText('Answered4')
    await expect(summary).toContainText('Flagged1')
    await page.getByTestId('submit-confirm').click()
    await expect(page.getByTestId('submitted')).toContainText('Results will be published on')
    await expect(page.getByTestId('submitted')).not.toContainText('%')
  })

  test('answers made offline sync on reconnect and survive a reload', async ({ page, context }) => {
    test.skip(test.info().project.name !== 'desktop', 'grid panel is desktop-only')
    await signUpCandidate(page)
    await registerAndStart(page, exam.examId, exam.slotId)
    await page.getByTestId('option-2').click()
    await page.getByTestId('next').click()
    await context.setOffline(true)
    await page.getByTestId('option-1').click()
    await expect(page.getByTestId('conn-status')).toBeVisible({ timeout: 20_000 })
    await context.setOffline(false)
    await expect(page.getByTestId('conn-status')).toBeHidden({ timeout: 30_000 })
    await page.reload()
    await expect(page.getByTestId('exam-screen')).toBeVisible()
    await expect(page.locator('#grid-0')).toHaveAttribute('aria-label', /answered/)
    await expect(page.locator('#grid-1')).toHaveAttribute('aria-label', /answered/)
    await expect(page.locator('#grid-2')).not.toHaveAttribute('aria-label', /answered/)
  })

  test('a transient 503 on submit is retried and the submit still completes (D-10)', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop', 'submit button in the side panel is desktop-only')
    await signUpCandidate(page)
    await registerAndStart(page, exam.examId, exam.slotId)
    await page.getByTestId('option-0').click()
    let calls = 0
    await page.route('**/v1/sessions/*/submit', (route) => {
      calls++
      return calls === 1
        ? route.fulfill({
            status: 503,
            contentType: 'application/json',
            body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Temporarily unavailable' } }),
          })
        : route.continue()
    })
    await page.getByTestId('submit-open').click()
    await page.getByTestId('submit-confirm').click()
    await expect(page.getByTestId('submitted')).toContainText('Results will be published on', { timeout: 20_000 })
    expect(calls).toBeGreaterThanOrEqual(2)
  })
})
