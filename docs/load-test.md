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

## Ireland optimized reruns and `flushServed` fix — 2026-12-21

Applied targeted application and scheduling changes on top of `8cb4fbc`:

- Merged five serial `startOrResume` eligibility/resume reads into one left-joined query (`server/api/src/modules/sessions/service.ts`).
- Parallelized independent `getPaper` and `getAnswers` reads in `buildState`.
- Merged `questionForCandidate` stem and options reads into one `jsonb_object_agg` query (candidate-visible fields only).
- In `processMessages` (`server/api/src/core/sessions.ts`), read `pendingFinal` and paper in parallel, skip paper reads for heartbeats, and write `lastHb` + `lastSeq` in one `hset`.
- Fixed `flushServed` (`server/api/src/core/finalize.ts`) to bind one `jsonb_each_text` parameter instead of Drizzle-expanded JS arrays inside `unnest(...)`, which had caused maintenance job failures when flushing multiple questions. Added regression tests in `server/api/src/core/sessions.test.ts` and `server/api/test/session.test.ts`.
- Set `CPUWeight=300` in `deploy/native/diu-api.service` and `deploy/native/diu-valkey.service`.

All 67 session/concurrency/WS integration tests and the four desktop candidate journeys passed before the final runs.
The Ireland trial runs below ran k6 1.3.0, the rebuilt API/worker, and dedicated Valkey against `diu_ie_trial`
(`aws-1-eu-west-1.pooler.supabase.com`) on the shared 4-vCPU Contabo host. No Sydney or production data was touched.

| Run   | VUs/mode | Mode | Checks  | HTTP p95  | Save p95  | Question p95 | Start p95 | Submit p95 | Current p95 |
| ----- | -------: | ---- | ------- | --------- | --------- | ------------ | --------- | ---------- | ----------- |
| FDlZd |        2 | WS   | 38/38   | 1.24 s    | 378.04 ms | 292.63 ms    | 1.50 s    | 1.13 s     | 161.86 ms   |
| FDlZd |        2 | REST | 84/84   | 702.37 ms | 303.62 ms | 280.30 ms    | 1.14 s    | 724.36 ms  | 138.06 ms   |
| mcLjH |        2 | WS   | 38/38   | 1.29 s    | 942.94 ms | 457.12 ms    | 1.63 s    | 1.12 s     | 156.68 ms   |
| mcLjH |        2 | REST | 84/84   | 781.31 ms | 345.74 ms | 292.40 ms    | 1.13 s    | 916.47 ms  | 199.71 ms   |
| bLN28 |        8 | WS   | 152/152 | 4.19 s    | 384.75 ms | 487.49 ms    | 4.32 s    | 1.66 s     | 525.96 ms   |
| bLN28 |        8 | REST | 336/336 | 967.01 ms | 354.24 ms | 489.40 ms    | 1.64 s    | 1.19 s     | 162.52 ms   |
| jjNht |        8 | WS   | 152/152 | 2.37 s    | 253.75 ms | 311.10 ms    | 2.56 s    | 1.37 s     | 319.13 ms   |
| jjNht |        8 | REST | 336/336 | 1.07 s    | 642.01 ms | 520.73 ms    | 1.58 s    | 1.76 s     | 273.01 ms   |

- **Data integrity (`jjNht`, after `flushServed` fix):** zero failed HTTP requests (120 WS, 216 REST). PostgreSQL confirmed
  8/8 submitted sessions, 8/8 results, 96/96 answers with selected options, and 96/96 `session_edit_receipts` per mode.
  `sum(app.questions.served_count)` matched the exact paper appearances (**192/192**, 0 mismatches, 0 unexpected nonzero).
  `worker.log` was **0 bytes** (no failed maintenance jobs), whereas `bLN28` logged two `flushServed` failures before the fix.
  The trial role `diu_ie_trial_rw` login was disabled afterward.
- **Host contention (`jjNht`):** 138 one-second `vmstat` samples showed 50.3% mean idle CPU, bursts up to 33 runnable
  tasks on 4 shared vCPUs, and swapping in 102/138 samples (~3.87 GiB swap used). `pidstat` (137 samples) showed max CPU
  scheduling wait of **29.13%** for the API (down from 55% before tuning), **36.89%** for the worker, and **12.62%** for
  Valkey; peak RSS was 353.5 MiB (API), 274.5 MiB (worker), and 7.4 MiB (Valkey).
- **Takeaway:** median WS save latency dropped to **108 ms** in `jjNht` (95.5 ms in `mcLjH`), and `start`/`submit`/`question`
  improved substantially over the baseline, but p95 autosave still misses **<150 ms** on the shared, swapping host with a
  colocated k6 generator. Next step is benchmarking on an isolated staging host with a separate load generator before
  making a VPS upgrade or 2,000-candidate capacity decision.

## Ireland performance investigation — 2026-12-21

At 06:55–06:58 UTC, repeated the Ireland trial below with timing probes in a temporary copy of
the 8cb4fbc API bundle. The worker, API and k6 generator shared the four-vCPU Contabo host.
Two candidates per mode, WS first, then REST using the same cache. All 122 checks passed.
After shutdown PostgreSQL confirmed four submitted sessions, four results, 48 answers and
48 matching receipts. Both k6 runs exited 99 on latency thresholds. Trial login disabled.

| Mode | HTTP p95 | Save p95  | Question p95 | Start p95 | Submit p95 |
| ---- | -------- | --------- | ------------ | --------- | ---------- |
| WS   | 1.52 s   | 308.69 ms | 620.74 ms    | 2.13 s    | 1.10 s     |
| REST | 1.10 s   | 312.09 ms | 296.66 ms    | 2.29 s    | 1.65 s     |

- PostgreSQL statement statistics across both Ireland trials showed 96 saves averaging 0.83 ms
  of execution (19.53 ms max). This excludes network and commit overhead. The API waited a median
  66 ms (WS) and 61 ms (REST) for the save query alone. Warm control reads took 25–110 ms.
- The API's event loop stalled up to 351 ms (WS) and 397 ms (REST). One-second pidstat samples
  showed the API waiting for CPU up to 55% of one interval. vmstat showed 59% mean idle CPU
  across the host, bursts of up to 26 runnable tasks and intermittent swapping. API and worker
  peak sampled RSS were 350 and 281 MiB. This suggests intermittent contention, not sustained
  CPU exhaustion. The probes and colocated generator may also contribute.
- All 24 first-run question lookups missed cache. All 24 second-run lookups hit. Median time
  inside questionForCandidate fell from 154 to 4 ms. A miss reads stem and options serially
  after the route fetches exam settings. Transport and cache state changed together.
- Next isolate the generator, compare cold and warm runs per transport, and trace request
  scheduling and database pool wait separately. Test merging the two content reads and
  reducing sequential cache operations while preserving durable acknowledgment and locks.
  Do not extrapolate to 2,000 candidates from these samples.

## Ireland synthetic trial — 2026-12-21

At 06:50–06:53 UTC the Contabo host ran k6 1.3.0, a private API and worker from 8cb4fbc in
test mode, and dedicated Valkey. The Ireland transaction pool connected to a separate trial
database with eight migrations, restricted runtime access and 63 synthetic questions. No live data
was copied. Email delivery was disabled. Two candidates took a fresh 12-question exam per mode.

| Mode | Checks | HTTP p95  | Question p95 | Save p95  | Start p95 | Submit p95 | Current p95 |
| ---- | ------ | --------- | ------------ | --------- | --------- | ---------- | ----------- |
| WS   | 38/38  | 2.00 s    | 782.81 ms    | 338.25 ms | 2.52 s    | 1.46 s     | 296.96 ms   |
| REST | 84/84  | 916.06 ms | 392.63 ms    | 254.23 ms | 1.73 s    | 959.37 ms  | 173.83 ms   |

Both runs exited 99 on latency thresholds. All 84 HTTP requests succeeded. After shutdown,
PostgreSQL held four submitted sessions, four results and 48 answers with matching sequence
receipts. The trial login was disabled. Twelve warm SELECT 1 probes took 27–45 ms. One-minute
load averaged 9.15 on four shared vCPUs during sampling. The generator shared the host with
the application. Profile on isolated infrastructure before any capacity or migration decision.

## Native loopback after migration 0007 — 2026-12-21

On the shared 4-vCPU Contabo host, k6 1.3.0 ran two candidates per mode against the disposable
loopback stack starting at 05:44 UTC. API and worker entrypoint hashes matched release 8cb4fbc.
Each run used a fresh synthetic exam. Both exited 99 on latency thresholds despite zero HTTP failures.

| Mode | Checks | HTTP p95  | Question p95 | Save p95  | Start p95 | Submit p95 | Current p95 |
| ---- | ------ | --------- | ------------ | --------- | --------- | ---------- | ----------- |
| WS   | 38/38  | 1.10 s    | 386.86 ms    | 148.10 ms | 1.21 s    | 947.20 ms  | 225.53 ms   |
| REST | 84/84  | 207.90 ms | 104.01 ms    | 270.72 ms | 208.80 ms | 143.26 ms  | 29.98 ms    |

Both runs reconciled 24/24 answers and two submitted sessions each. PostgreSQL independently confirmed
the session and answer counts. WS missed overall HTTP and question targets. REST missed the save target.
The generator shared the host with the application. Resource peaks were not captured. Repeat on isolated
staging with a separate generator before drawing capacity conclusions.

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
