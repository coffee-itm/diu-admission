# Candidate load tests (R-072)

Use native k6 **1.3.0** against an isolated loopback rehearsal or explicitly authorized staging only.
Each run writes real sessions and submits the exam. Prepare a **fresh** synthetic exam per mode, with the
API CLI configured for the same disposable database and signing environment as the target. It needs a seeded
admin, program and published MATH/LOGIC questions. Keep email delivery isolated. From the repository root:

```sh
umask 077
tokens=$(mktemp)
pnpm --filter @diu/api cli load-prepare --n 1 --out "$tokens"
k6 run --no-usage-report -e TOKENS="$tokens" -e MODE=ws -e VUS=1 \
  -e BASE=http://127.0.0.1:3000 -e CANDIDATE_ORIGIN=http://127.0.0.1:5173 load/smoke.js
rm -f "$tokens"
```

Use the actual API and allowed candidate origins (no paths or trailing slashes). Repeat with `MODE=rest`
for signed PATCH batches. Defaults: REST, one VU, loopback API port 3000, `load/tokens.json` relative to the
repository root. Prefer the absolute private path above. Never enable HTTP debug, archive the token file
with the script or publish credentials. `load-prepare` issues two-hour tokens; delete them after each run.

For staging, pass `-e BASE=https://api.staging.example.edu -e AUTHORIZED_STAGING_HOST=api.staging.example.edu
-e CANDIDATE_ORIGIN=https://candidate.staging.example.edu` instead of the loopback origins, substituting
the approved exact hosts. Remote targets require HTTPS/WSS; redirects are disabled. Increase `--n` and `VUS`
together, up to 2,000 total candidates. All VUs start together. Production-mode limits include 20 starts and
30 WS upgrades per IP per minute. Coordinate distinct authorized generator IPs and disjoint token files per
generator. Keep rate limits intact. Verify overlapping active sessions and WS connections server-side;
2,000 starts alone do not prove concurrency. Aggregate raw latency samples across generators, not their p95s.

### Reading the results

- Each candidate fetches each question, waits 2–6 s, sends a signed answer and heartbeat, then submits
  after all acknowledgements. `ws_answer_ack_ms` measures send to the exact answer sequence's ack, excluding
  heartbeat acks, handshake and signing. WS p95 and REST `http_req_duration{name:state}` p95 must each be
  **<150 ms** in their respective runs. No fallback or retries mask dropped connections.
- Candidate HTTP p95 **<300 ms** overall, question and current-session readback; separate burst guards
  for start (<2 s) and submit (<1 s). Require zero failed requests and all checks passing.
- `answers_acknowledged` and `answers_reconciled` must both equal `12 × VUS` for `load-prepare`.
  `sessions_reconciled` must equal `VUS`: after submit, `GET /v1/sessions/current?exam=…` must return
  the same submitted session and every selected option by question ID. Missing acks, mismatches and incomplete
  iterations fail the run. This checks candidate-visible state, which may be cached. Separately reconcile
  durable Postgres answers after recovery drills and exercise the 2,000-submit/30 s deadline storm.
- Record revision, host profile, run window, peak concurrency, p95s, errors, counts, API/worker CPU and RSS,
  database pool use, queue lag and Valkey memory. Staging capacity and recovery remain unverified until measured.

## Native loopback rehearsal (R-072) — 2026-12-20

Before migration 0007, k6 1.3.0 with two WS candidates exited 99. All 38 checks passed, with zero failed HTTP
requests and 24/24 acknowledged answers matching readback. A later PostgreSQL check found both sessions
submitted with 12 selected options each and cursor 24. This count cannot confirm individual option parity after failover.

Latency failed: p95 WS answer acknowledgement 240.79 ms, HTTP overall 3.63 s, start 5.74 s, question 404.56 ms,
submit 1.22 s. Current-session readback passed at 41.85 ms. Repeat both modes on the final staging build and
capture resource peaks, durable answer parity and deadline-storm results before launch.

## Historical REST load test (R-060) — 2026-11-18

The original REST run used an open exam with 500 registered candidates and k6 1.3.0.
Each virtual candidate: start → 12 × (fetch question, wait 2–6 s, signed answer + heartbeat) → submit.
**Worst case on purpose: all 500 start in the same second.**

Machine: one developer laptop; **one** API process (dev mode, tsx), one worker, Postgres + Valkey in Docker.

| Run | Change                                                                           |                     Start p95 | Question p95 | Autosave p95 | Submit p95 |       Failures |
| :-- | :------------------------------------------------------------------------------- | ----------------------------: | -----------: | -----------: | ---------: | -------------: |
| 1   | baseline                                                                         | (hidden in overall p99 6.2 s) |       451 ms |        29 ms |          — |              0 |
| 2   | —                                                                                |                        39.5 s |       812 ms |       227 ms |     894 ms |    40 / 12,000 |
| 3   | exposure counters moved to Valkey (no row locks at start) + single-flight caches |                         7.7 s |       486 ms |        26 ms |      74 ms |              0 |
| 4   | DB pool 10 → 20                                                                  |                     **4.2 s** |   **166 ms** |    **25 ms** |  **96 ms** | **0 / 13,000** |

§18.3 targets: autosave p95 < 150 ms ✅ · candidate REST p95 < 300 ms ✅ (question fetch) · no errors ✅.
The simultaneous-start burst (4.2 s p95) is the remaining hot spot; with candidates starting over a few minutes and
3–6 API replicas (§17.3) it disappears. **2,000-concurrent run and the deadline submit storm still need a staging host**
sized per §17.3 (one laptop isn't representative).

## Analytics at 30k results (R-033) — 2026-11-18

`pnpm --filter @diu/api cli analytics-bench --n 30000` (scratch database `diu_bench`): seeds 30,000 finished candidates
across all programs with 12 answers each (360,000 answer rows), refreshes the §8.5 materialized views, then calls every
analytics endpoint 40× through the real routes + auth as an admin and as a department head.

| Step                                                              |       Time |
| :---------------------------------------------------------------- | ---------: |
| Seed 30k results + 360k answers                                   |      7.3 s |
| `app.refresh_analytics()` (all 5 views, concurrently refreshable) | **488 ms** |
| Worst endpoint p95 (`summary`, admin)                             | **7.1 ms** |

All 14 endpoint/role combinations: p95 2.2–7.1 ms (target < 1 s). The worker refreshes every minute only when the
change counter moved, so idle periods cost nothing; during a live exam the refresh is ~0.5 s/min of one DB connection.

## Recompute at 30k results (D-28) — 2026-11-19

`pnpm --filter @diu/api cli recompute-bench --n 30000 [--page 1000] [--q 60]` (dev database): seeds 30,000 finished
candidates with 60 answers each and a real 60-question paper per session, then runs `recomputeExam` in one transaction
while sampling RSS / heap every 100 ms. The api container limit is 768 MB. The first row runs the bundled `dist/cli.js` inside the production api image
under that limit; the other rows ran through `tsx` on the host, whose baseline is part of their RSS figure.

| Run (30,000 results × 60 answers = 1.8M answer rows)                                               |  Recompute |  Peak heap |   Peak RSS | Result                 |
| :------------------------------------------------------------------------------------------------- | ---------: | ---------: | ---------: | :--------------------- |
| **Production api image, `docker compose run api` (768 MB / 1.5 CPU, V8 heap limit 432 MB), paged** | **50.7 s** | **147 MB** | **298 MB** | **done, 30k changed**  |
| Paged (1,000/page), default heap (16 GB host: lazy GC)                                             |     46.8 s |     371 MB |     725 MB | done, 30k changed      |
| Paged (1,000/page), `--max-old-space-size=256`                                                     |     53.8 s |     158 MB |     494 MB | done, 30k changed      |
| Unpaged (`--page 100000`, the old behaviour), `--max-old-space-size=256`                           |          — |          — |          — | **heap out of memory** |

The authoritative figure is the first row: the bundled `dist/cli.js` in the production api image under the service's own limits (baseline RSS 210 MB before the recompute; `NODE_ENV=test` only to pass the dev-only guard). The other rows ran through `tsx` on the host, whose ~300 MB baseline inflates RSS. The default-heap peak there is uncollected garbage on a host with plenty of memory. Capped at 256 MB (Node sizes its heap
from the cgroup limit in the container, so it collects earlier there), the paged run's working set is ~158 MB and it
completes, while loading everything at once (the pre-D-28 behaviour) runs out of memory. Seeding took 74–84 s per run.
The bench leaves its synthetic exams in the dev database.
