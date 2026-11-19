# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/). Task IDs (`R-0xx`, `D-xx`) refer to
[`docs/STATUS.md`](docs/STATUS.md) and [`docs/rebuild_plan.md`](docs/rebuild_plan.md) §16.

## [Unreleased]

`v0.1.0` will be tagged once R-037 (staging launch rehearsal) is complete. Progress is tracked on the
[project board](https://github.com/coffee-itm/diu-admission/projects).

### Added

- **Foundation (P0):** pnpm + Turborepo monorepo with strict TypeScript, ESLint (React Compiler rules, no raw
  colors), Prettier, Vitest, Husky and commitlint (R-001). Docker images for api/worker/web/backup, and a
  production-mode dev stack behind Caddy (R-002). CI workflow covering lint, typecheck, unit, integration
  (Testcontainers), build, audit, Trivy, SBOM and GHCR (R-003). Drizzle schema, append-only triggers and seed
  (R-004). Supabase hardening SQL (R-005). Zod-validated config, security headers, rate limiting, metrics,
  `/health` and `/ready` (R-006). Pure domain package for scoring, shuffling, the paper builder, ranking,
  violation policy, reconnects and RBAC (R-007). Design tokens and themes (R-008). Typed API client (R-009).
- **Core (P1):** candidate auth with OTP, lockout, refresh rotation and reuse detection (R-010). Staff
  invitations and mandatory TOTP (R-011). Email via Nodemailer + React Email (R-012). Org units (R-013).
  Candidate portal (R-014) and staff console (R-015). Question bank with versioning, review workflow, CSV
  import and image upload (R-016, R-017). Exam builder with slots, thresholds, security profile and preflight
  (R-018, R-019). Exam registration (R-020).
- **Exam engine and integrity (P2):** secure exam start and one-question delivery (R-021). WebSocket
  protocol with HMAC, sequence numbers and REST fallback (R-022). Submit, expiry and scoring (R-023).
  Hash-chained violation events (R-024). Offline handling and reconnects (R-025). Candidate exam UI with an
  IndexedDB queue (R-026). Detectors #1–#12, #18 and #19, including devtools traps and a per-session pixel
  watermark (R-027). Live proctoring console (R-028, R-029). Results, merit ranking, scheduled release, and
  integrity review (R-030–R-032). Analytics materialized views and dashboards (R-033, R-034). Production
  compose and a backup/restore drill (R-035, R-036).
- **Advanced (P3):** AI settings, question generation, deduplication, item statistics, insights and "ask
  the data" (R-040–R-044). Safe Exam Browser support (R-045). Webcam proctoring with MediaPipe in a worker
  (R-046). Image render mode (R-047). Collusion detection (R-048). Replica failover drill (R-049). Monitoring
  stack with Prometheus, Loki, Grafana and alerts (R-050). Hourly audit anchors (R-051).
- **Hardening (P4):** 500-concurrent k6 load test (R-060), security review (R-061), and accessibility plus
  performance passes (R-062).
- OpenAPI document and `/v1/docs` (D-06a). `Idempotency-Key` on submit and release (D-06b). Cloudflare
  Turnstile on auth forms (D-06d).

### Changed

- The `exam.close` / `exam.close_partial` audit entries record how many sessions ended with each status (D-19).
- `EMAIL_DRIVER` accepts only `smtp` | `console`. Use SES through its SMTP credentials (D-06c).
- The whole repository is now Prettier-formatted, so the `lint-staged` check passes (D-16). CI also runs
  `prettier --check .` (D-11).
- R-003: CI is fully green (`check` + `images`).

### Security

- Container images pass the CI Trivy gate (no fixable HIGH/CRITICAL): the api/worker runtime images no longer ship
  npm/npx/corepack/yarn, all images apply Alpine updates at build time, and the web image runs Caddy 2.11.9 rebuilt with
  Go 1.27.4 and `golang.org/x/net` v0.62.0 (D-22).

### Fixed

- D-28: recomputing a 30,000-result exam works inside the API container's memory limit (it now pages through results;
  peak 298 MB of 768 MB), with the same single-run and all-or-nothing guarantees. The release center shows progress on
  its buttons, and "Release now" waits for a running recompute instead of timing out.
- D-27: a results release can't be applied twice (a concurrent duplicate or the overdue sweep now waits and becomes
  a no-op), and a recompute runs at most once per exam at a time (a second request gets 409). Each recompute is atomic,
  and a release waits for an in-flight recompute, so it publishes the recomputed scores.
- R-062: the candidate landing page is prerendered at build time and hydrated, so on a slow 3G connection its content
  paints from the HTML (LCP 2.6 s → 1.4 s). A web font subset that the CSP blocked (it was inlined as a `data:` URI)
  now loads. Missing static assets return 404 instead of a cached HTML page, and console pages are no longer cached
  heuristically across deploys.
- D-26: API calls from both apps time out instead of hanging on a stalled connection (candidate 20 s, console 30 s;
  longer for AI, imports, exports and releases; none for recompute). A token refresh that fails on the network, or with
  a 5xx during a deploy, no longer signs a candidate out mid-exam.
- D-24: a candidate on the REST fallback whose session has a pending terminate decision now gets it applied and sees
  the outcome (no endless 409 until reload or the deadline sweep). An unexpected error while reconnecting closes with
  a prompt retry instead of a 10-second wait.
- D-23: the candidate app runs only one submit at a time (the button and the time-up auto-submit share it), and while
  it runs, its result decides how the exam ends: a racing "session ended" from the REST fallback can't show
  "terminated" for a submitted exam.
- D-25: image-mode questions (`render_mode = image`) are rendered in a worker-thread pool with byte-bounded layout
  caches, so a burst of image fetches no longer stalls the API for everyone (event-loop max ~17 ms during 30 concurrent
  renders). New settings `RENDER_WORKERS` (defaults to the container's CPU quota − 1) and `RENDER_QUEUE_MAX`. Load
  shedding answers a retryable 503 `RATE_LIMITED` with `Retry-After` instead of a 500, and the candidate app retries
  question images.
- D-18: the OpenAPI document marks public routes (health, sign-up, login, 2FA, password reset, public programs,
  invitations) as needing no token, and describes refresh/logout as using the refresh cookie.
- D-08: the per-session lock renews its lease while held, and reports a lost lease (`session_lock_lost_total`; also
  `session_lock_wait_seconds`, on both the API and the worker). D-09: sessions that have ended and are reloaded into
  Valkey now expire after an hour instead of staying forever.
- D-01: the session event hash chain forked after staff actions.
- D-02: a flaky analytics integration test.
- D-03: per-session serialization of state writes.
- D-04: concurrent deadline extends could lose an update.
- D-05: answers arriving during finalize went unscored.
- D-07: transient WS errors dropped messages.
- D-12: wrong end screen after a forced close (verified end to end: E2E J1–J5).
- D-13: partial close and audit counts.
- D-14: lost auto-terminate decisions.
- D-17: missed offline detection after a failed finalize.
- D-10: the candidate app retries a submit that hits a busy session (409), a timeout or a server error, with the same
  `Idempotency-Key`, and the auto-submit at time-up keeps retrying until the grace period ends.
- D-15: the REST fallback no longer gets stuck "offline" after one failed call (which stopped heartbeats), and an ended
  session now shows the true outcome (submitted vs. terminated) instead of nothing.
- D-19: a terminate/disqualify decision that couldn't be applied straight away (session busy) is now kept until it is
  applied; a later submit, expiry or exam close can't turn it into "submitted", and the session accepts no more answers
  meanwhile. D-20: a multi-device resume that triggers the policy now ends the session. D-21: a reconnect after the
  grace period gets the true outcome, or a prompt retry when busy.
- The CI workflow had invalid YAML (flow mappings containing `${{ }}`), so GitHub would have rejected it.

### Known issues

See "Known defects / follow-ups" in [`docs/STATUS.md`](docs/STATUS.md): D-11 (diagnostics in place) is open.
