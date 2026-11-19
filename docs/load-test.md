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
