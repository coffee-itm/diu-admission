# Load test (R-060) — 2026-11-18

`pnpm --filter @diu/api cli load-prepare --n 500` creates an open exam with 500 registered candidates and tokens;
`docker run --rm --network host -v "$PWD/load:/load" -w /load -e BASE=http://localhost:3000 -e VUS=500 grafana/k6:1.3.0 run smoke.js`.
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
