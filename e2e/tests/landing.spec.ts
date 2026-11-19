import { expect, test } from '@playwright/test'
import { CANDIDATE } from '../utils'

// R-062: `/` is prerendered into index.html (slow-network LCP); every other route gets the empty shell (app.html).
// Needs the production build (Docker stack); `vite dev` serves the empty shell everywhere.
const HERO = 'One admission test for every DIU program.'
// Only meaningful against a production build (CANDIDATE_URL set, e.g. the Docker stack): skip under `vite dev`.
test.skip(!process.env.CANDIDATE_URL, 'needs the prerendered production build (set CANDIDATE_URL)')

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false })

  test('/ shows the hero and the sign-up link from the HTML alone', async ({ page }) => {
    await page.goto(`${CANDIDATE}/`)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HERO)
    await expect(page.getByTestId('cta-signup')).toBeVisible()
  })

  test('other routes get the empty shell', async ({ page }) => {
    const res = await page.goto(`${CANDIDATE}/dashboard`)
    expect(res?.status()).toBe(200)
    await expect(page.locator('#root')).toBeEmpty()
    await expect(page.getByText(HERO)).toHaveCount(0)
  })
})

test('with JavaScript the page has exactly one h1 and no CSP violations', async ({ page }) => {
  const violations: string[] = []
  page.on('console', (m) => /content security policy|trusted type/i.test(m.text()) && violations.push(m.text()))
  await page.goto(`${CANDIDATE}/`)
  await page.getByTestId('cta-signup').waitFor()
  await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1)
  expect(violations).toEqual([])
})

// The prerendered `/` is hydrated, not replaced: the painted <h1> (the LCP element) must stay the same node.
for (const theme of [null, 'dark']) {
  test(`hydration keeps the prerendered nodes (stored theme: ${theme})`, async ({ page }) => {
    const messages: string[] = []
    page.on('console', (m) => messages.push(m.text()))
    page.on('pageerror', (e) => messages.push(e.message))
    await page.addInitScript((t) => {
      if (t) localStorage.setItem('diu.theme', t)
      document.addEventListener('DOMContentLoaded', () => {
        ;(window as unknown as { __h1: Element | null }).__h1 = document.querySelector('h1')
      })
    }, theme)
    await page.goto(`${CANDIDATE}/`)
    await page.getByTestId('cta-signup').waitFor()
    await page.waitForLoadState('networkidle')
    const same = await page.evaluate(() => {
      const first = (window as unknown as { __h1: Element | null }).__h1
      return first !== null && first === document.querySelector('h1')
    })
    expect(same, 'the <h1> node is replaced on load (createRoot instead of hydrate)').toBe(true)
    expect(messages.filter((t) => /hydrat/i.test(t))).toEqual([])
    if (theme) await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
  })
}
