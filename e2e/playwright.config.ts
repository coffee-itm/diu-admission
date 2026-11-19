import { defineConfig, devices } from '@playwright/test'

// E2E (§18.1): runs against `docker compose --profile infra up -d` + `pnpm dev`, or the containerized stack
// (`docker compose --profile dev up -d`) with CANDIDATE_URL=http://localhost:8080 CONSOLE_URL=http://localhost:8080/console
// E2E_RESET_RATE_LIMITS=1.
// CANDIDATE_URL / CONSOLE_URL can point at a staging deployment instead.
const automationFlags = { args: ['--disable-blink-features=AutomationControlled'] }

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: automationFlags },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions: automationFlags } },
    {
      name: 'tablet-768',
      testMatch: /j1-candidate|responsive/,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 768, height: 1024 },
        screen: { width: 768, height: 1024 },
        launchOptions: automationFlags,
      },
    },
    {
      name: 'mobile-360',
      testMatch: /j1-candidate|responsive/,
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 760 },
        screen: { width: 360, height: 760 },
        launchOptions: automationFlags,
      },
    },
  ],
})
