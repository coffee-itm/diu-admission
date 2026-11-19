import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { createAdminCli, publishExam, registerAndStart, signUpCandidate, staffApi, uniq } from '../utils'

// J1 — candidate journey: sign-up → verify → dashboard → register slot → pre-check → full exam → submitted.
test.describe('J1 candidate', () => {
  let exam: { examId: string; slotId: string }
  test.beforeAll(async () => {
    const admin = uniq('admin')
    createAdminCli(admin)
    const { api, token } = await staffApi(admin)
    exam = await publishExam(api, token)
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
