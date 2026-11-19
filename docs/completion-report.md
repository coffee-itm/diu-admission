# Completion report: leftover tasks (2026-11-18)

A running log of the work that closes the remaining 🟡/⬜ items in [STATUS.md](STATUS.md). It is updated as each item
finishes.

## Baseline fixes

- `pnpm test` was red. `@diu/db`, `@diu/worker` and `@diu/ui` have no unit tests, so Vitest exited 1. They now use
  `--passWithNoTests`. The `e2e` package's `test` script started Playwright inside the unit run, which needs the
  running stack, so it is renamed to `test:e2e`. The root `pnpm test:e2e` is unchanged.
- Integration baseline: 58/58 green against the compose stack.

## Progress

| Item                  | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| :-------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-033 analytics views | ✅ 5 materialized views + change-counter triggers + `refreshAnalytics` worker job (every minute, skipped when nothing changed; also at release). Endpoints read the views with role scope. 30k results: worst p95 **7.1 ms**, refresh **488 ms**. New integration test `analytics.test.ts`                                                                                                                                                                                                  |
| R-036 restore drill   | ✅ Real drill with the production `backup` image: 30k-result DB → 14.5 MB encrypted dump (6 s) → restore + verify (4.7 s) **PASS**. `verify.sh` now also checks the audit-chain head hash (checksum, §9 rule 3). Negative checks: a flipped byte → FAIL exit 1; wrong key → abort. **Bug fixed:** `dump.sh` never recorded `diu:backup:last` (redis-cli missing from the image, then an empty-username URL), so the "backup too old" health signal was always stale, and `\|\| true` hid it |
| R-049 failover        | ✅ New `infra/replica/promote.sh` automates steps 2–3: re-enables _all_ disabled triggers, `setval`s _all_ owned sequences including `__migrations`, refreshes the views. Isolated drill (`local-switch-drill.sh`): primary killed → API ready on the replica in **6.7 s**, then audit writes, chain verified, append-only guard active. **Bug fixed:** `setup.sh` could never subscribe (`CREATE SUBSCRIPTION` inside `DO`)                                                                |
| R-050 monitoring      | ✅ locally (🟡 until staging) Started and verified: targets up, 9 rules, Loki ingesting 15 services, Grafana dashboards, **alert email delivered** (a real "disk > 80 %" on this machine). Added the missing §19 alerts + worker gauges (`backup_last_success_timestamp_seconds`, `exams_live`, `replica_*`) + node-exporter. **Bugs fixed:** Alloy config never parsed (Alloy was crash-looping); Alertmanager pointed at a placeholder SMTP host                                          |
| R-027 detectors       | ✅ #9 console-getter + debugger-timing traps (prod only, zero false positives in E2E); #19 invisible per-session pixel pattern with rotation-safe decoder. +8 unit tests                                                                                                                                                                                                                                                                                                                    |
| R-046 webcam          | ✅ code / 🟡 device test. MediaPipe moved to a classic Web Worker (CSP + Trusted Types safe) with fallback; pure `ProctorAnalyzer` (+6 tests); new **E2E J5** green. Found: BlazeFace detects a "face" in Chromium's default fake camera, so J5 feeds a generated blank Y4M. Real mid-range Android still to test                                                                                                                                                                           |
| R-062 perf/a11y       | 🟡 **Bug fixed: Caddy served JS/CSS uncompressed** (491 KB → 160 KB). Candidate LCP 4.2 → **2.4 s** on Lighthouse mobile, a11y 100, SEO 100 (robots.txt added). On DevTools' harsher 562 ms-RTT 3G preset LCP is 5.8 s (SPA render). A prerendered landing page would be needed for that                                                                                                                                                                                                    |
| E2E harness           | J2–J4 hardcoded the Vite dev port, now use `CONSOLE`/`consoleLink()`. Opt-in `E2E_RESET_RATE_LIMITS=1` lets the suite run against the production-mode stack, where the real limits (register 5/h per IP) apply. **14/14 green**                                                                                                                                                                                                                                                             |
| Dev compose           | Worker `CONTAINER_REPLICA_URL`; `S3_REGION=us-east-1` for versitygw (the audit-anchor job failed in containers with R2's `auto`, so I'll confirm at the next hourly run)                                                                                                                                                                                                                                                                                                                    |

## Final verification (2026-11-19)

lint ✅ · typecheck ✅ · unit **336** ✅ · integration **59** ✅ · E2E **14 passed / 2 skipped by design** ✅ (Docker stack)

## Still open: needs things only you can provide

| Item               | Blocker                                                                                         |
| :----------------- | :---------------------------------------------------------------------------------------------- |
| R-003 CI on GitHub | The repo has **no commits and no remote**. Say the word and I'll make the initial commit        |
| R-005 / R-063      | Supabase Pro project, domains/DNS, server, SMTP relay, R2 bucket                                |
| R-035 / R-060      | A staging host (2,000-concurrent + deadline storm can't be measured meaningfully on one laptop) |
| R-037 tag `v0.1.0` | Needs a commit, plus staging green                                                              |
| R-040              | A real AI provider key (tested against the mock only)                                           |
| R-045              | A Windows machine with Safe Exam Browser                                                        |
| R-046              | A mid-range Android phone (2 fps check)                                                         |
| R-061              | External pen test                                                                               |
| R-064              | A pilot department                                                                              |
| Ops note           | This machine's root disk is **81 % full** (the new alert caught it)                             |

## Single Compose file (2026-11-19)

`compose.yaml` at the root is now the only Compose file (the three `infra/compose/*.yml` files are gone), with profiles
`infra · dev · monitoring · replica · backup · prod`. dev and prod share the same service definitions, and container values
come from `CONTAINER_*` variables with dev defaults (`.env.example`). Verified: `--profile dev --profile monitoring up -d --build`
starts 15 services, existing volumes reattach, monitoring targets up, **E2E 14/14 green**, `--profile '*' down` stops all.
**Bugs fixed on the way:** the production `migrate` job ran `dist/cli.js`, but the build emitted `dist/index.js`, so a
prod deploy could never start. CI pushed `…/diu-api` while the prod compose pulled `…/diu/api`. CI didn't build the
`backup` image.
