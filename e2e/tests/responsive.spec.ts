import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CANDIDATE, CONSOLE, consoleLogin, createAdminCli, uniq } from '../utils'

// Every screen must work at phone / tablet / desktop widths (§15.5): no horizontal page scroll, no critical a11y issues.
const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
const critical = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations
    .filter((v) => v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes[0]?.html}`)

test('candidate public pages fit the screen', async ({ page }) => {
  for (const path of ['/', '/signup', '/login', '/forgot']) {
    await page.goto(`${CANDIDATE}${path}`)
    await page.locator('main').waitFor()
    expect(await noHorizontalScroll(page), path).toBe(true)
    expect(await critical(page), path).toEqual([])
  }
})

test('console pages fit the screen', async ({ page }) => {
  const admin = uniq('admin')
  createAdminCli(admin)
  await consoleLogin(page, admin)
  for (const path of [
    '/',
    '/questions',
    '/reviews',
    '/exams',
    '/exams/new',
    '/live',
    '/integrity',
    '/results',
    '/analytics',
    '/users',
    '/org',
    '/settings',
    '/audit',
    '/health',
    '/gallery',
  ]) {
    await page.goto(`${CONSOLE}${path}`)
    await page.locator('main').waitFor()
    await page.waitForLoadState('networkidle')
    expect(await noHorizontalScroll(page), path).toBe(true)
    expect(await critical(page), path).toEqual([])
  }
})
