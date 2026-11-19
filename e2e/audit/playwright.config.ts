import { defineConfig } from '@playwright/test'

// Standalone responsive audit (R-066). NOT part of CI or `pnpm test:e2e`: run `pnpm --filter @diu/e2e audit:responsive`.
// Same prerequisites as the E2E suite (`docker compose --profile infra up -d` + `pnpm dev`, or CANDIDATE_URL/CONSOLE_URL).
export default defineConfig({
  testDir: '.',
  testMatch: /audit\.spec\.ts/,
  timeout: 45 * 60_000,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { launchOptions: { args: ['--disable-blink-features=AutomationControlled'] } },
})
