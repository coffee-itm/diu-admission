# DIU Admission — Rebuild Plan

> **Status:** Approved for build · **Written:** 2026-11-18 · **Owner:** Admin (project lead)
> **What this is:** the complete, agent-executable plan to rebuild DIU Admission (Daffodil International University's
> university-wide admission aptitude exam) from scratch as a production system.
> **How to use it:** build agents execute **one task from §16 at a time**, reading only the sections the task lists.
> This file is the source of truth for DIU Admission. Where it disagrees with the old `context/` docs, **this file wins**.

---

## Table of contents

1. [Product summary](#1-product-summary)
2. [Final decisions](#2-final-decisions)
3. [Roles and permissions](#3-roles-and-permissions)
4. [Feature specification](#4-feature-specification)
5. [System architecture](#5-system-architecture)
6. [Technology stack](#6-technology-stack)
7. [Repository structure](#7-repository-structure)
8. [Database design](#8-database-design)
9. [Backup and disaster recovery](#9-backup-and-disaster-recovery)
10. [API design](#10-api-design)
11. [Exam engine](#11-exam-engine)
12. [Anti-cheat system](#12-anti-cheat-system)
13. [Security architecture](#13-security-architecture)
14. [AI integration](#14-ai-integration)
15. [UI/UX and design system](#15-uiux-and-design-system)
16. [Delivery plan and task list](#16-delivery-plan-and-task-list)
17. [Docker, deployment and scaling](#17-docker-deployment-and-scaling)
18. [Testing and quality gates](#18-testing-and-quality-gates)
19. [Observability and operations](#19-observability-and-operations)
20. [Environment variables](#20-environment-variables)
21. [Agent instructions](#21-agent-instructions)
22. [Risks and limits](#22-risks-and-limits)
23. [Future roadmap](#23-future-roadmap)
24. [What to port from v1](#24-what-to-port-from-v1)

---

## 1. Product summary

DIU Admission runs **one centralized aptitude exam** for applicants to **all DIU programs**.

- **Faculty Members** write questions → **Department Heads** review them → the **Dean** gives final approval.
  Only approved questions enter the exam bank.
- The **Dean** (or Admin) creates and runs the centralized exam: schedule, sections, thresholds, anti-cheat rules,
  reconnect limit, result release time.
- **Candidates** register with email verification, pick their intended program, and take a timed MCQ exam
  in the browser (remote) or in Safe Exam Browser (campus labs).
- The server scores everything. **Results are never shown right after the exam.** They are published to every
  candidate **at once**, at a release time set by the Dean/Admin, by email and in the portal.
- Strong anti-cheat: detection + automatic penalties (warn → terminate → disqualify) with admin-set limits,
  disconnect tracking with an admin-set reconnect window, and true lockdown in labs.
- AI (any OpenAI-compatible provider) helps with question generation, recommendations, analytics insights and
  integrity explanations.

**Quality bar:** production. Not a prototype. No mock data paths in production builds.

**Exam defaults (configurable per exam):** 5 sections (Mathematical Reasoning, Logical & Analytical Thinking,
Basic IT Literacy, English Proficiency, Business & Management Aptitude), 10 questions each, 54 minutes, single attempt.

---

## 2. Final decisions

| # | Topic | Decision |
|:--|:--|:--|
| D1 | Repository | **New repo** (`diu_admission`), pnpm + Turborepo monorepo, **strict TypeScript** everywhere |
| D2 | Frontend | React 19 + Vite + React Router 7 + Tailwind CSS v4 + shadcn/ui (Radix). Two apps: **candidate** and **console** (staff) |
| D3 | Backend | **Fastify 5 on Node.js 24 LTS**. API + separate **worker** process (BullMQ) |
| D4 | Primary database | **Supabase Postgres** (managed, separate from our servers) + **pgvector** |
| D5 | Backup database | Managed Supabase standby and PITR, gated on a timed recovery drill. Disposable PostgreSQL 17 + pgvector for native tests only |
| D6 | Backup files | Compressed `pg_dump` nightly (hourly during exam windows) to local disk **and** Cloudflare R2 |
| D7 | Live/hot data | Authenticated native loopback **Valkey**, AOF always, noeviction: presence, autosave, limits, queues, pub/sub |
| D8 | Object storage | **Cloudflare R2** (S3 API): backups, webcam snapshots, CSV imports, question images |
| D9 | Portability | Separate Cloudflare Pages projects, outbound tunnel and versioned native Ubuntu API/worker releases; Compose is legacy |
| D10 | Verification | **Email OTP only** (free options first). SMS is future work behind a provider interface |
| D11 | Language | **English only**. No Bangla |
| D12 | Theme | **Dark / light / system** toggle |
| D13 | Look | **Modern, professional, user-friendly**. Token-driven so the style can shift (institutional ↔ modern) without rewriting screens |
| D14 | Results | **No PDF.** No instant result. **Scheduled mass release** by Dean/Admin, delivered by email + portal at once |
| D15 | Exam venues | **Hybrid**: per-exam **security profile** `LAB` (Safe Exam Browser required) or `REMOTE` (any browser, detect + penalize) |
| D16 | Webcam proctoring | **Optional per exam** (REMOTE). On-device AI (MediaPipe), low-res snapshots for review |
| D17 | Live console | **Basic version in MVP** (live status, alerts, warn/terminate). Advanced features later |
| D18 | AI | OpenAI-compatible: **admin sets base URL, API key, model** (per task). Server-side only |
| D19 | Hierarchy | Admin → Dean → Department Head → Faculty Member → Candidate (§3) |
| D20 | Timeline | **ASAP**: MVP in ~4 weeks with AI agents, then hardening (§16) |

---

## 3. Roles and permissions

### 3.1 Hierarchy

```
Admin (system owner — you)
 └─ Dean            scope: one Faculty (e.g. FSIT) or the whole University
     └─ Department Head    scope: one Department
         └─ Faculty Member (teacher)   scope: one Department
 Candidate (student) — outside the staff tree
```

- A **Dean with University scope** runs the centralized exam. A **Dean with Faculty scope** approves questions for
  departments in their faculty and sees that faculty's analytics.
- "Faculty" as an **org unit** (group of departments) and "Faculty Member" as a **role** are different things.
  UI always says "Faculty Member" for the teacher role.
- Staff accounts are **invited** by a higher role (never public sign-up). Public sign-up creates **candidates only**.

### 3.2 Org model

`Faculty (org unit) → Department → Program`. A candidate picks a **Program**. A Department Head sees candidates whose
program belongs to their department. A Faculty-scoped Dean sees their faculty's departments.

### 3.3 Permission matrix

| Capability | Admin | Dean (Univ) | Dean (Faculty) | Dept Head | Faculty Member | Candidate |
|:--|:-:|:-:|:-:|:-:|:-:|:-:|
| Manage users & roles | ✅ all | ✅ below Dean | ✅ own faculty, below Dean | ✅ invite Faculty Members (own dept) | ❌ | ❌ |
| System settings, AI provider, SMTP | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| Org units / programs | ✅ | ✅ | view | view | view | view programs |
| Write / edit own draft questions | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| AI question generation | ✅ | ✅ | ✅ | ✅ | ✅ | ❌ |
| Review questions (dept stage) | ✅ | ✅ | ✅ | ✅ own dept | ❌ | ❌ |
| Final approve questions | ✅ | ✅ | ✅ own faculty | ❌ | ❌ | ❌ |
| See answer keys | ✅ | ✅ | ✅ own faculty | ✅ own dept | ✅ own questions | ❌ never |
| Create / publish exam | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Security policy, reconnect limit | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Live console (warn / terminate) | ✅ | ✅ | view own faculty | view own dept | ❌ | ❌ |
| Integrity review decisions | ✅ | ✅ | ✅ own faculty | recommend only | ❌ | ❌ |
| Schedule / postpone result release | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Results, rankings, merit lists | ✅ | ✅ | ✅ own faculty | ✅ own dept | ❌ | own result after release |
| Analytics + AI insights | ✅ | ✅ | ✅ own faculty | ✅ own dept | own question stats | ❌ |
| Audit log | ✅ | ✅ (exam scope) | ❌ | ❌ | ❌ | ❌ |
| Override anything (logged) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |

**Enforcement:** server-side on every endpoint through a single `authorize(user, action, resource)` policy module
(`shared/domain/policy.ts`). The client hides UI only for convenience. A **policy matrix test** must cover every cell.

---

## 4. Feature specification

IDs (`F-xxx`) are stable; tasks in §16 cite them.

### 4.1 Identity and accounts

| ID | Feature |
|:--|:--|
| F-AUTH-01 | Candidate sign-up: full name, email, BD mobile (`^(?:\+?880\|0)?1[3-9]\d{8}$`, stored `+8801…`), program, SSC GPA, HSC GPA, HSC group, password (≥ 10 chars, zxcvbn score ≥ 3) |
| F-AUTH-02 | **Email OTP verification** (6 digits, 10-min expiry, max 5 attempts, resend cooldown 60 s). Unverified candidates can log in but cannot register for an exam |
| F-AUTH-03 | Login with email + password. Generic error (no user enumeration). Per-account lockout 5 fails / 15 min (still generic 401), per-IP rate limit (429) |
| F-AUTH-04 | Sessions: 15-min access JWT **in memory**, opaque refresh token in `httpOnly; Secure; SameSite=Strict` cookie, rotated on every use, **reuse detection revokes the whole family** |
| F-AUTH-05 | Password reset by email OTP; revokes all refresh tokens |
| F-AUTH-06 | **Staff 2FA (TOTP) mandatory** for Admin, Dean, Dept Head; optional for Faculty Member. Recovery codes |
| F-AUTH-07 | Staff invitation by email link (single-use, 72 h), role + scope fixed by the inviter |
| F-AUTH-08 | Logout everywhere; active device list for staff |
| F-AUTH-09 | Admin bootstrap via CLI: `pnpm --filter api cli create-admin` (no default credentials anywhere) |

### 4.2 Question bank and approval workflow

| ID | Feature |
|:--|:--|
| F-QB-01 | Question: section, stem (5–2000 chars, Markdown subset + optional image), 4 options (unique), correct option, difficulty (easy/medium/hard), explanation, tags, department |
| F-QB-02 | **Workflow:** `draft → submitted → dept_approved → approved`; `changes_requested` (back to author) and `rejected` from either review stage; `approved → retired` |
| F-QB-03 | Every transition stores actor, time, comment. Inline review comments on a question |
| F-QB-04 | **Approved questions are immutable.** Editing creates a new version (draft) linked to the old one; the old one stays usable until the new one is approved |
| F-QB-05 | Only `approved` questions can be selected for an exam. A served question can't be deleted, only retired |
| F-QB-06 | Bulk CSV import (max 5 MB / 2,000 rows) with dry-run, per-row validation report; imported as `draft` |
| F-QB-07 | **Duplicate detection** by pgvector similarity (warn ≥ 0.92 cosine) on create/import |
| F-QB-08 | Review queues per role with filters (section, difficulty, status, author, department), bulk approve/send back |
| F-QB-09 | Bank health view: count of approved questions per section × difficulty vs. what the exam needs (target ≥ 10× served) |
| F-QB-10 | Item statistics after each exam: % correct, average time, discrimination index |

### 4.3 Exam management (centralized exam)

| ID | Feature |
|:--|:--|
| F-EX-01 | Exam: title, registration window, exam window (`startAt`/`endAt`, shown Asia/Dhaka, stored UTC), duration, sections (`questionCount`, difficulty mix), shuffle rules |
| F-EX-02 | Thresholds: `overallMinPercent` (50), `sectionMinPercent` (40), `conditionalMinPercent` (40), `maxFailedSectionsForConditional` (2); optional **per-program overrides** |
| F-EX-03 | **Security profile** `LAB` or `REMOTE` + **violation policy** (§12.4) + **reconnect limit** (§12.5) + webcam on/off |
| F-EX-04 | Status `draft → scheduled → live → closed → results_released → archived`. Structural fields lock once any candidate starts |
| F-EX-05 | Candidate exam registration (verified email required); optional lab seat/slot assignment for LAB |
| F-EX-06 | **Result release schedule** `releaseAt` (§4.5). Must be after the last slot ends |
| F-EX-07 | Pre-flight check before publishing: bank has enough approved questions per section/difficulty, SMTP works, release time valid |
| F-EX-08 | Multiple exam slots (e.g. morning/afternoon) sharing one exam definition, each with its own window |

### 4.4 Candidate exam experience

| ID | Feature |
|:--|:--|
| F-TS-01 | Dashboard: exam status, countdown to the window, device/browser check, "Start" / "Resume" |
| F-TS-02 | Pre-exam: rules, system check (camera if required, fullscreen, network), **integrity declaration**, SEB check for LAB |
| F-TS-03 | One question per screen, 4 options, next/prev across sections, section tabs, question grid (not visited / answered / skipped / flagged), flag for review, clear answer |
| F-TS-04 | **Server-held timer** with clock-offset sync; warning state + pulse under 5 min; `aria-live` announcements at 10/5/1 min |
| F-TS-05 | **Autosave** on every change (debounced 1 s) + heartbeat; offline queue in IndexedDB; idempotent with `seq` |
| F-TS-06 | **Resume on any device** inside the reconnect limit (§12.5) |
| F-TS-07 | Submit with confirmation (answered / unanswered / flagged counts). Server auto-submits at deadline |
| F-TS-08 | After submit: "Exam submitted. Results will be published on **<releaseAt>**." Nothing else |
| F-TS-09 | Keyboard answering (1–4 / A–D), accessible focus, works at 360 px on mid-range Android over 3G |

### 4.5 Results and scheduled release

| ID | Feature |
|:--|:--|
| F-RS-01 | Scoring on the server at submit/expiry using the pure function in `shared/domain/scoring.ts` (deterministic, unrounded comparisons) |
| F-RS-02 | Result stored with status **`withheld`**. No candidate-facing endpoint returns a withheld result (tested) |
| F-RS-03 | Dean/Admin **preview** results, merit lists and integrity flags before release |
| F-RS-04 | Schedule, **postpone**, or re-schedule `releaseAt`; recompute results after a key fix or threshold change (old values kept in history) |
| F-RS-05 | **At `releaseAt`** the worker flips all results to `released` in one transaction, unlocks the portal, and queues one email per candidate |
| F-RS-06 | Email sending in batches with provider rate limits, retries with backoff, bounce tracking, and a **delivery report** (sent / failed / pending) |
| F-RS-07 | Disqualified candidates receive a "disqualified for integrity violation" notice instead of a score (wording configurable) |
| F-RS-08 | Merit list per program: rank by percentage desc, time taken asc, submit time asc; standard competition ranking (1,2,2,4); excludes disqualified by default; CSV export |
| F-RS-09 | Candidate portal result view after release: total, %, section breakdown, recommendation (Eligible / Conditionally Eligible / Not Eligible) |

### 4.6 Live console (MVP: basic)

| ID | Feature |
|:--|:--|
| F-LC-01 | Real-time table of active sessions: candidate, program, status (online / offline / submitted / terminated), progress, time left, risk level, violations |
| F-LC-02 | Live alert feed (violations, disconnects, auto-terminations) with filters and sound toggle |
| F-LC-03 | Actions: **warn** (message shown on candidate screen), **terminate**, **extend time** (with reason), **allow reconnect** beyond the limit. All audited |
| F-LC-04 | Counters: registered, started, active, offline, submitted, terminated |

### 4.7 Analytics

| ID | Feature |
|:--|:--|
| F-AN-01 | Cards: registrations, verified, started, completed, completion rate, average %, eligibility split |
| F-AN-02 | Charts: section averages, score distribution histogram, eligibility donut, per-program table, submissions over time, integrity risk distribution |
| F-AN-03 | Filters: exam, faculty, department, program. Data scoped by role |
| F-AN-04 | **AI insights** panel and **"Ask the data"** (§14) |
| F-AN-05 | Question analytics: difficulty and discrimination per item, flagged weak items |

### 4.8 Admin and system

| ID | Feature |
|:--|:--|
| F-AD-01 | Users: list, invite, change role/scope, disable, reset 2FA, force logout |
| F-AD-02 | Org units: faculties, departments, programs |
| F-AD-03 | Settings: SMTP provider, **AI provider (base URL, API key, model per task)**, branding (name, logo, primary color), email templates |
| F-AD-04 | **Audit log** viewer (hash-chained, §13.6) with filters and export |
| F-AD-05 | System health: API, worker, Valkey, Supabase, replica lag, last backup, queue depth |

---

## 5. System architecture

### 5.1 Diagram

```
                  Candidates (browser / Safe Exam Browser)        Staff (browser)
                                   │  HTTPS (HTTP/2, HTTP/3) + WebSocket
                 ┌─────────────────▼─────────────────────────────────▼───────────┐
   DOCKER HOST   │  Caddy — TLS, security headers, static files, load balancing   │
                 └──┬───────────────────────┬──────────────────────┬─────────────┘
       exam.<domain>│        console.<domain>│           api.<domain>│
       candidate SPA│             console SPA│                       │
                                                ┌──────────────────▼──────────────┐
                                                │  api (Fastify)  × N replicas    │
                                                │  REST /v1 + WebSocket /v1/ws    │
                                                └──┬──────────────┬──────────┬────┘
                                                   │              │          │
                                       ┌───────────▼──┐   ┌───────▼──────┐   │
                                       │ Valkey        │◄──┤ worker × N   │   │
                                       │ hot state,    │   │ BullMQ jobs: │   │
                                       │ presence,     │   │ flush, score,│   │
                                       │ pub/sub,      │   │ release,mail,│   │
                                       │ rate limit,   │   │ AI, backup,  │   │
                                       │ queues (AOF)  │   │ expiry sweep │   │
                                       └──────────────┘   └──┬───────────┘   │
                                                             │               │
                                                   ┌─────────▼───────────────▼──┐
                                                   │ Supabase Postgres + pgvector│  CLOUD
                                                   │ PRIMARY (Supavisor pooler)  │
                                                   └─────────────────────────────┘
      (no local replica: the Docker `pg-replica` was removed 2026-11-22 — Supabase is the only database, §8.6)
   ┌─────────────────────┐   compressed dumps      ┌─────────────────────────────┐
   │ backup (cron)       ├────────────────────────►│ Cloudflare R2 (S3)          │  CLOUD
   │ → /backups volume   │   snapshots, imports    │ backups / snapshots / files │
   └─────────────────────┘                         └─────────────────────────────┘
                     worker ──► SMTP provider (Brevo / SES / Gmail SMTP; Mailpit in dev)
                     worker ──► AI provider (OpenAI-compatible base URL, admin-set)
   monitoring profile: Prometheus · Grafana · Loki · Alloy · Uptime Kuma
```

### 5.2 Principles

1. **Server-authoritative.** The browser displays and reports. The server decides time, paper, score, risk, penalties.
2. **Stateless API.** Any API replica can serve any request. Session hot state lives in Valkey; durable state in Postgres.
3. **Data off the app host.** The primary database is Supabase (managed, separate). Local replica + R2 dumps are the
   second and third layers (§9).
4. **Two frontends.** The candidate app is tiny and locked down (strict CSP, no charts, no staff code). The console app is
   lazy-loaded and richer. Separate origins isolate cookies and CSP.
5. **Shared domain package.** Scoring, risk, policy, validation schemas and types live in one package used by the API,
   worker and both apps.
6. **Native deployment.** See [R-072](plans/R-072.md) and [deploy](runbooks/deploy.md); older container diagrams describe the previous deployment.
7. **Defence in depth.** Validation at the edge, authorization in a policy module, Postgres RLS deny-by-default,
   response schemas that strip secret fields, audit log on every staff write.

### 5.3 Hot path: exam autosave

```
Candidate answer ─► WS message {seq, questionId, option, t}  (or REST fallback)
   api: validate session + seq ─► Valkey HSET session:{id}:answers  (AOF everysec)
                                ─► Valkey XADD session events stream
   worker (every 10 s): batch-flush dirty sessions ─► Postgres (one multi-row upsert)
   on submit / expiry / terminate: synchronous flush ─► score ─► result (withheld)
```

- At 2,000 concurrent candidates this is ~200 batched rows/s to Postgres instead of thousands of single writes.
- Valkey uses AOF persistence (`appendfsync everysec`). Worst case on a host crash: ≤ 10 s of answers not yet in
  Postgres **and** ≤ 1 s not in AOF. Tune `FLUSH_INTERVAL_MS` down for stricter durability.

### 5.4 Domains and origins

| Origin | Serves | CSP |
|:--|:--|:--|
| `exam.<domain>` | Candidate SPA (landing, sign-up, dashboard, exam, result) | Strictest: `script-src 'self'`, Trusted Types, no inline, no eval, `connect-src` api only, `frame-ancestors 'none'` |
| `console.<domain>` | Staff SPA | Strict, allows chart workers |
| `api.<domain>` | REST + WebSocket | JSON only, CORS allowlist of the two origins |

Single-domain path mode (`/`, `/console`, `/api`) is supported by Caddy config for small deployments.

---

## 6. Technology stack

Pin exact versions at project start (latest stable of each major below) and update monthly via Renovate.

### 6.1 Frontend

| Concern | Choice | Notes |
|:--|:--|:--|
| Framework | **React 19** + **React Compiler** | No manual `useMemo`/`useCallback`/`memo` |
| Build | **Vite** (current major) | Per-app configs, bundle budget check in CI |
| Routing | **React Router 7** (library mode, SPA) | Import from `react-router` |
| Styling | **Tailwind CSS v4** (`@import "tailwindcss"`, `@theme`) | Semantic tokens (§15) |
| Components | **shadcn/ui** on **Radix UI** primitives, in `client/ui` | Owned code, restyle freely |
| Icons | **lucide-react** | Tree-shaken |
| Server state | **TanStack Query v5** | Query keys per resource |
| Client state | **Zustand** | Exam engine + UI prefs only |
| Forms | **react-hook-form** + **Zod** (shared schemas) | |
| Tables | **TanStack Table** | Console lists, server pagination |
| Charts | **Recharts** | Console only, lazy-loaded |
| Motion | **Motion** (`motion/react`) | Respects `prefers-reduced-motion`; minimal on the exam screen |
| Toasts | **sonner** | |
| Dates | **date-fns** + `@date-fns/tz` (Asia/Dhaka) | |
| Offline queue | **IndexedDB** via `idb-keyval` | Exam autosave queue + offline log |
| Webcam AI | **@mediapipe/tasks-vision** (face detector, object detector) in a Web Worker | Lazy-loaded only when webcam required |
| Fonts | **Inter** variable + **JetBrains Mono** (timer), **self-hosted** | No Google Fonts (CSP) |

### 6.2 Backend

| Concern | Choice | Notes |
|:--|:--|:--|
| Runtime | **Node.js 24 LTS** | |
| HTTP | **Fastify 5** | Plugin encapsulation |
| Validation | **Zod 4** + `fastify-type-provider-zod` | Request **and response** schemas |
| WebSocket | **@fastify/websocket** | Exam channel + console channel |
| ORM / migrations | **Drizzle ORM** + **drizzle-kit**, driver **postgres.js** | `prepare: false` (Supavisor transaction mode) |
| Security plugins | `@fastify/helmet`, `@fastify/cors`, `@fastify/rate-limit` (Valkey store), `@fastify/cookie`, `@fastify/under-pressure` | |
| Auth crypto | **argon2** (argon2id), **jose** (JWT), **otplib** (TOTP), Node `crypto` (HMAC, AES-256-GCM, `randomInt`) | |
| Jobs | **BullMQ** on Valkey | Separate `worker` app |
| Cache/presence | **Valkey 8** via **ioredis** | |
| Email | **Nodemailer** + **React Email** templates | Provider driver: `smtp` / `console` (SES, Brevo, etc. via SMTP) |
| Object storage | **@aws-sdk/client-s3** against **Cloudflare R2** | Presigned URLs for uploads/downloads |
| CSV | **csv-parse** / **csv-stringify** | Streaming |
| AI | **openai** SDK with `baseURL` from settings | Any OpenAI-compatible provider |
| Logging | **pino** (JSON) + request id | |
| Metrics/traces | **prom-client** + **OpenTelemetry** SDK | |
| Errors | **Sentry SDK** → self-hosted **GlitchTip** or Sentry free | |

### 6.3 Data and infrastructure

| Concern | Choice |
|:--|:--|
| Primary DB | **Supabase Postgres** (free for dev/pilot → **Pro** for live exams) + **pgvector** |
| Pooler | **Supavisor** (Supabase's pooler): transaction mode for API/worker, direct/session for migrations |
| Backup DB | **Postgres** (same major version as Supabase) + pgvector in Docker as a **logical replication subscriber** |
| Dumps | `pg_dump -Fc` + **zstd**, encrypted with **age**, to `/backups` volume + R2 |
| Hot data | **Valkey 8** (AOF on) |
| Files | **Cloudflare R2** (free 10 GB) |
| Proxy/TLS | **Caddy 2** (automatic HTTPS) |
| Containers | **Docker** + **Docker Compose** (profiles: `dev`, `prod`, `monitoring`) |
| Monitoring | **Prometheus**, **Grafana**, **Loki**, **Grafana Alloy**, **Uptime Kuma** |
| CI/CD | **GitHub Actions**: lint, typecheck, test, build, **Trivy** scan, SBOM (**Syft**), push to **GHCR** |
| Deps | **Renovate** |
| Lockdown | **Safe Exam Browser** (Windows, macOS, iPadOS) with server-verified Config Key |

### 6.4 Tooling

TypeScript (strict, `noUncheckedIndexedAccess`), **ESLint** flat config (+ `eslint-plugin-react-compiler`,
`eslint-plugin-security`), **Prettier**, **Vitest**, **Testing Library**, **Playwright** (+ `@axe-core/playwright`),
**k6**, **Testcontainers** (Postgres + Valkey for integration tests), **Husky** + **lint-staged**,
**Conventional Commits** (commitlint).

---

## 7. Repository structure

```
diu_admission/
├── client/                        # everything the browser runs
│   ├── candidate/                 # Candidate SPA (exam.<domain>)
│   │   └── src/
│   │       ├── app/               # router, providers, layouts
│   │       ├── pages/             # landing, auth, dashboard, precheck, exam, submitted, result
│   │       ├── features/
│   │       │   ├── auth/
│   │       │   ├── exam/          # engine store, timer, autosave, ws client, question view, grid
│   │       │   ├── integrity/     # detectors, violation reporter, watermark, offline log
│   │       │   └── proctor/       # webcam worker (MediaPipe), snapshot uploader
│   │       └── lib/               # api client, clock sync, idb
│   ├── console/                   # Staff SPA (console.<domain>)
│   │   └── src/
│   │       ├── app/
│   │       ├── pages/             # dashboard, questions, reviews, exams, live, integrity, results,
│   │       │                      # release, analytics, ask-data, users, org, settings, audit, health
│   │       └── features/
│   ├── ui/                        # design tokens, theme presets, shadcn components, layouts
│   └── api-client/                # typed fetch client + TanStack Query hooks built on the schemas
├── server/                        # everything the VM runs
│   ├── api/                       # Fastify API
│   │   └── src/
│   │       ├── server.ts  app.ts  config.ts
│   │       ├── plugins/           # db, valkey, auth, security, errors, zod, ws, metrics
│   │       ├── modules/
│   │       │   ├── auth/          # routes.ts service.ts schemas.ts
│   │       │   ├── users/  org/  questions/  reviews/  exams/  registrations/
│   │       │   ├── sessions/      # start, state, events, submit, ws handlers
│   │       │   ├── integrity/     # policy engine, reviews, SEB verification
│   │       │   ├── live/          # console channel
│   │       │   └── results/  release/  analytics/  ai/  settings/  audit/  files/  health/
│   │       └── cli/               # create-admin, rotate-keys, seed
│   ├── worker/                    # BullMQ processors
│   │   └── src/jobs/              # flushSessions, expireSessions, scoreSession, releaseResults,
│   │                              # sendEmail, aiTask, embedQuestion, itemStats, backupDump,
│   │                              # replicaHealth, purgeRetention, auditAnchor
│   ├── db/                        # Drizzle schema, migrations, RLS SQL, seed, replication SQL
│   └── email/                     # React Email templates
├── shared/                        # imported by both sides — the contract
│   ├── domain/                    # PURE TS, no IO: scoring, risk, violation policy, policy (RBAC),
│   │                              # paper builder, ranking, constants, types
│   ├── schemas/                   # Zod schemas = API contract (requests, responses, events)
│   └── config/                    # tsconfig, eslint, prettier, vitest presets
├── infra/
│   ├── docker/                    # Dockerfiles (api, worker, web/caddy, backup)
│   ├── caddy/Caddyfile
│   ├── compose/                   # docker-compose.yml + .dev.yml + .prod.yml + .monitoring.yml
│   ├── backup/                    # dump.sh, restore.sh, verify.sh
│   ├── replica/                   # subscription setup, health checks
│   ├── monitoring/                # prometheus, grafana dashboards, loki, alloy
│   └── seb/                       # Safe Exam Browser config templates (.seb)
├── e2e/                             # Playwright suites
├── load/                          # k6 scripts
├── docs/                          # ADRs, runbooks, API reference (generated OpenAPI)
├── .github/workflows/
├── turbo.json  pnpm-workspace.yaml  package.json  .env.example
└── AGENTS.md                      # short agent rules pointing at this plan
```

---

## 8. Database design

Postgres on Supabase. All tables in schema `app`. UUIDv7 primary keys (generated in app — time-ordered,
index-friendly). `created_at`/`updated_at timestamptz` everywhere.

### 8.1 Tables

**Identity & org**

| Table | Key columns |
|:--|:--|
| `faculties` | id, code (unique), name |
| `departments` | id, faculty_id → faculties, code, name |
| `programs` | id, department_id → departments, code (unique), name, active |
| `users` | id, email (citext unique), password_hash, role (`admin\|dean\|dept_head\|faculty_member\|candidate`), status, email_verified_at, totp_secret_enc, totp_enabled, last_login_at |
| `staff_scopes` | user_id → users, scope_type (`university\|faculty\|department`), faculty_id?, department_id? |
| `candidate_profiles` | user_id PK → users, full_name, phone, program_id → programs, ssc_gpa, hsc_gpa, hsc_group |
| `refresh_tokens` | id, user_id, family_id, token_hash, expires_at, used_at, revoked_at, ip, user_agent |
| `otp_codes` | id, user_id, purpose (`verify_email\|reset_password`), code_hash, expires_at, attempts, consumed_at |
| `invitations` | id, email, role, scope jsonb, invited_by, token_hash, expires_at, accepted_at |

**Question bank**

| Table | Key columns |
|:--|:--|
| `sections` | id, code (`MATH\|LOGIC\|IT\|ENGLISH\|BUSINESS`…), name, sort |
| `questions` | id, section_id, department_id, author_id, status, stem, image_key?, difficulty, explanation, tags text[], version, parent_id? (previous version), embedding vector?, served_count, stats jsonb |
| `question_options` | id, question_id, label (`a–d`), text, is_correct — **separate table, never joined into candidate queries** |
| `question_reviews` | id, question_id, stage (`dept\|dean`), reviewer_id, decision (`approve\|changes_requested\|reject`), comment |
| `question_comments` | id, question_id, author_id, body, resolved |

**Exams & sessions**

| Table | Key columns |
|:--|:--|
| `exams` | id, title, status, reg_start_at, reg_end_at, duration_min, sections jsonb (`[{sectionId, count, difficultyMix}]`), thresholds jsonb, program_overrides jsonb, security_profile (`LAB\|REMOTE`), violation_policy jsonb, reconnect_limit_sec, webcam_required, render_mode (`text\|image`), seb_config_key_hash?, release_at, released_at?, created_by |
| `exam_slots` | id, exam_id, start_at, end_at, capacity, location? |
| `registrations` | id, exam_id, slot_id, candidate_id, seat?, status; **unique (exam_id, candidate_id)** |
| `sessions` | id, registration_id **unique** (single attempt), status (`active\|submitted\|expired\|terminated\|disqualified`), started_at, deadline_at, submitted_at, paper jsonb (question ids + version + option order), session_key_enc, device_id, ip, user_agent, seb_verified, offline_total_sec, resume_count, risk_score, risk_level, violation_counts jsonb, terminated_reason |
| `session_answers` | session_id, question_id, option_id?, flagged, visited, time_ms, seq — PK (session_id, question_id) |
| `session_events` | id (bigserial), session_id, type, client_ts, server_ts, payload jsonb, prev_hash, hash — **append-only**, monthly partitions |
| `disconnects` | id, session_id, offline_at, online_at, server_gap_sec, client_gap_sec, decision (`resumed\|disqualified\|admin_allowed`) |
| `proctor_snapshots` | id, session_id, taken_at, object_key, flags text[] (`no_face\|multi_face\|phone\|looking_away`) |

**Results & integrity**

| Table | Key columns |
|:--|:--|
| `results` | id, session_id **unique**, exam_id, candidate_id, program_id, section_scores jsonb, total_score, total_questions, percentage numeric(5,2), eligibility, failed_sections text[], time_taken_sec, thresholds_used jsonb, status (`withheld\|released`), disqualified bool, history jsonb |
| `integrity_reviews` | id, session_id, reviewer_id, decision (`cleared\|suspicious\|disqualified`), note, ai_summary |
| `result_releases` | id, exam_id, scheduled_at, executed_at, executed_by, counts jsonb, status |
| `notifications` | id, user_id, channel (`email`; `sms` later), template, status (`queued\|sent\|failed\|bounced`), provider_id, attempts, last_error |

**System**

| Table | Key columns |
|:--|:--|
| `settings` | key PK, value jsonb, secret_enc bytea? (AI key, SMTP password — AES-256-GCM) |
| `ai_jobs` | id, type, requested_by, input jsonb, output jsonb, model, tokens_in, tokens_out, cost_estimate, status |
| `audit_logs` | id bigserial, actor_id, action, entity, entity_id, diff jsonb, ip, at, prev_hash, hash — append-only |
| `audit_anchors` | id, last_audit_id, hash, anchored_at (hourly anchor copied to R2) |

### 8.2 Integrity rules in the database

- Unique constraints: one registration per (exam, candidate); one session per registration; one result per session.
- CHECK constraints on percentages (0–100), statuses (enums), `deadline_at > started_at`.
- `session_events` and `audit_logs`: `INSERT` only for the app role (`REVOKE UPDATE, DELETE`).
- Transactions for start (registration check + paper + session), submit (flush + score + result), and release.

### 8.3 Supabase hardening

- **Disable the Supabase Data API (PostgREST) or expose no schemas.** The app schema is `app`, never `public`.
- **Enable RLS on every table with no permissive policies** for `anon`/`authenticated` (deny all). The backend
  connects as a dedicated role `app_rw` (granted only the DML it needs). Migrations run as `app_owner`.
- `ai_reader` role: `SELECT` only on curated analytics views (no PII, no answer keys), `statement_timeout = 5s`.
- `replicator` role for the local replica subscription (publication on durable tables only).
- Supabase network restrictions: allow only the app host's IP (when on Pro).

### 8.4 Indexes (minimum)

`questions(status, section_id, difficulty)`, `questions USING hnsw (embedding vector_cosine_ops)`,
`registrations(exam_id, status)`, `sessions(status, deadline_at)`, `session_events(session_id, id)`,
`results(exam_id, program_id, percentage DESC, time_taken_sec)`, `audit_logs(entity, entity_id)`, `notifications(status)`.

### 8.5 Analytics

Materialized views refreshed by the worker after submit batches and at release:
`mv_exam_summary`, `mv_section_averages`, `mv_program_breakdown`, `mv_item_stats`. Merit lists use
`RANK() OVER (PARTITION BY program_id ORDER BY percentage DESC, time_taken_sec, submitted_at)`.

### 8.6 Capacity

Sizing target: **30,000 registrations per exam, 2,000+ concurrent sessions**.
Per session ≈ 50 answer rows + ~200 events ≈ 60 KB → 30k sessions ≈ 1.8 GB per exam. Supabase **free (500 MB) is for
dev/pilot only**; production exams need **Pro** (8 GB included). Webcam snapshots live in R2, not Postgres.

---

## 9. Backup and disaster recovery

Three layers. **Supabase is the deployed primary.** R-072 supersedes the removed replica and container steps below with [managed recovery](runbooks/failover.md) and [native timers](runbooks/backup-restore.md). Local tests never use the primary.

| Layer | What | RPO | How to recover |
|:--|:--|:--|:--|
| 1 | **Supabase Postgres** (managed, off our host). On Pro: daily backups + optional PITR | — | — |
| 2 | ~~**Local Postgres replica** in Docker (`pg-replica`)~~ — **removed 2026-11-22**: Supabase is the only database, so no local replica is provisioned. R-049 needs a decided host (Supabase read replica / IPv4 add-on, or a restore-based failover) | — | Promote with `infra/replica/promote.sh` against whatever `REPLICA_URL` is chosen (runbook `docs/runbooks/failover.md`) |
| 3 | **Compressed encrypted dumps** (`pg_dump -Fc` + zstd + age) — nightly, **hourly during exam windows**, retain 30 daily + 12 monthly; to `/backups` volume **and** R2 | ≤ 1 h in windows | `infra/backup/restore.sh <file>` into Supabase, the replica, or any Postgres |

Rules:

1. **Migrations apply to both** the primary and the replica (logical replication doesn't copy schema changes).
   `pnpm db:migrate` runs against both targets; CI checks schema parity.
2. The worker job `replicaHealth` reports replication lag and slot size every minute. Alert if lag > 60 s or retained
   WAL > 100 MB. If the replica is down > 6 h, the job **drops the slot** (protects Supabase disk) and alerts; the
   replica is then re-seeded from the latest dump.
3. `verify.sh` restores the latest dump into a scratch container weekly and runs row-count + checksum checks.
4. The dump decryption key (private half of `BACKUP_AGE_RECIPIENT`) is kept off the host (password manager).
5. **Connectivity caveat:** Supabase direct connections may be IPv6-only. Logical replication needs a direct
   (non-pooled) connection. If the host has no IPv6, enable Supabase's IPv4 add-on or fall back to **15-minute dumps**
   during exam windows. Decided in task R-005.

---

## 10. API design

REST JSON under `/v1`, WebSocket at `/v1/ws`. Zod schemas in `shared/schemas` are the contract; OpenAPI is generated
from them (`/v1/docs` in non-prod only).

### 10.1 Conventions

- Envelope: success `{ data, meta? }`; error `{ error: { code, message, details? }, requestId }`.
- Every response includes `serverTime` (ISO) for clock sync.
- Cursor pagination `?cursor=&limit=` (max 100).
- Idempotency: `Idempotency-Key` header on submit/release; `seq` on session state.
- Error codes: `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`,
  `EMAIL_NOT_VERIFIED`, `EXAM_NOT_OPEN`, `ALREADY_ATTEMPTED`, `SEB_REQUIRED`, `SESSION_EXPIRED`, `SESSION_TERMINATED`,
  `RECONNECT_WINDOW_EXCEEDED`, `STALE_SEQ`, `RESULT_WITHHELD`, `QUESTION_IN_USE`, `EXAM_LOCKED`, `INVALID_TRANSITION`.

### 10.2 Endpoints

| Area | Endpoints |
|:--|:--|
| Auth | `POST /auth/register` · `POST /auth/verify-email` · `POST /auth/resend-otp` · `POST /auth/login` · `POST /auth/2fa/verify` · `POST /auth/refresh` · `POST /auth/logout` · `POST /auth/forgot` · `POST /auth/reset` · `GET /me` · `POST /me/2fa/setup` · `POST /invitations/:token/accept` |
| Users & org | `GET/POST /users` · `PATCH /users/:id` · `POST /users/:id/disable` · `POST /invitations` · CRUD `/faculties` `/departments` `/programs` · `GET /programs/public` |
| Questions | `GET/POST /questions` · `GET/PATCH /questions/:id` · `POST /questions/:id/submit` · `POST /questions/:id/review` · `POST /questions/:id/new-version` · `POST /questions/:id/retire` · `POST /questions/import?dryRun=` · `GET /questions/:id/similar` · `GET /review-queue` |
| Exams | `GET/POST /exams` · `PATCH /exams/:id` · `POST /exams/:id/preflight` · `POST /exams/:id/publish` · `POST /exams/:id/close` · CRUD `/exams/:id/slots` · `GET /exams/:id/seb-config` |
| Candidate | `GET /candidate/exams` · `POST /candidate/exams/:id/register` · `GET /candidate/dashboard` |
| Sessions | `POST /sessions` (start) · `GET /sessions/current` · `GET /sessions/:id/questions/:index` · `PATCH /sessions/:id/state` (REST fallback) · `POST /sessions/:id/events` · `POST /sessions/:id/submit` · `POST /sessions/:id/snapshots/presign` |
| Live | WS channel `console:exam:{id}` · `POST /live/sessions/:id/warn` · `/terminate` · `/extend` · `/allow-reconnect` |
| Integrity | `GET /integrity/sessions?risk=` · `GET /integrity/sessions/:id` (timeline, disconnects, snapshots) · `POST /integrity/sessions/:id/review` |
| Results | `GET /results?exam=&program=` · `GET /results/merit?exam=&program=` · `GET /results/export.csv` · `POST /exams/:id/recompute` · `GET /candidate/result` (403 `RESULT_WITHHELD` before release) |
| Release | `GET/PUT /exams/:id/release` (schedule/postpone) · `GET /exams/:id/release/report` |
| Analytics | `GET /analytics/summary` · `/sections` · `/programs` · `/timeline` · `/items` · `/integrity` |
| AI | `POST /ai/questions/generate` · `POST /ai/questions/:id/improve` · `GET /ai/recommendations` · `POST /ai/insights` · `POST /ai/ask` · `POST /ai/integrity/:sessionId/explain` |
| Settings & audit | `GET/PUT /settings/:key` · `POST /settings/ai/test` · `POST /settings/smtp/test` · `GET /audit` · `GET /health` · `GET /ready` · `GET /metrics` (internal only) |

### 10.3 WebSocket protocol (exam channel)

Client → server: `hello {sessionId, token, deviceId, lastSeq}` · `answer {seq, qid, opt|null, timeMs}` ·
`flag {seq, qid, on}` · `nav {seq, index}` · `event {seq, type, clientTs, data}` · `hb {seq, clientTs, focused, visible, fullscreen}`
(every 5 s) · `offline_log {entries, mac}` on reconnect.
Server → client: `ack {seq}` · `time {serverTime, deadline}` · `warn {message, level}` · `terminated {reason}` ·
`policy {remaining: {tab_hidden: 2, …}}` · `submitted`.
Every message carries `mac = HMAC-SHA256(sessionKey, payload)` — anti-replay/forgery from third parties (§13.4).

---

## 11. Exam engine

### 11.1 Start (`POST /sessions`)

Checks, each with its own error code: email verified → registered for this exam/slot → slot window open →
no existing session (single attempt; resume returns the current one) → integrity declaration timestamp present →
**LAB:** SEB Config Key header valid (§12.3) → webcam permission granted if `webcam_required`.

Then in one transaction:
1. Build the **served paper** with `shared/domain/paper.ts`: per section, sample `count` approved questions honoring
   the difficulty mix using `crypto.randomInt`, prefer the least-exposed questions in this exam (lowest `served_count`
   among ties), shuffle question order and option order.
2. Store the paper snapshot (question ids + version + option permutation) and `deadline_at = started_at + duration`.
3. Generate a random **session key** (32 bytes), store encrypted, return once to the client over TLS.
4. Warm Valkey: `session:{id}` hash, presence key, policy counters.

### 11.2 Question delivery

- `GET /sessions/:id/questions/:index` returns **one** question: stem, options (permuted labels), no correct flag,
  no explanation. The response schema physically has no such fields.
- Client prefetches **only the next** question. The whole paper is never downloadable in one response.
- `render_mode = image` (optional, REMOTE): the server renders stem + options to a WebP (Satori → resvg) with the
  watermark baked in; text never reaches the DOM or the JSON. Trade-off: weaker accessibility — off by default,
  the Dean enables it per exam.

### 11.3 Timer

- `deadline_at` is authoritative. Client shows `deadline − (Date.now() + offset)`; offset from `serverTime` on every
  message (median of the last 5).
- Server finalizes at `deadline + 30 s` grace: lazily on the next request **and** via the `expireSessions` job every 15 s.
- Time keeps running while offline (the reconnect rule still applies, §12.5).

### 11.4 Autosave and state

See §5.3. The client keeps an IndexedDB queue of unacked messages; on reconnect it replays them by `seq`; the server
ignores already processed sequences. Answer, flag and navigation retries must match the stored edit receipt;
conflicting or unverifiable retries return `CONFLICT` without acknowledgement. Saves after deadline + grace → `SESSION_EXPIRED`.

### 11.5 Submit / expire / terminate

Flush Valkey → Postgres, score with `shared/domain/scoring.ts`, write `results` with **`status = withheld`**, mark the
session terminal, publish `submitted` to the client and console. Idempotent: a second submit returns `{ submitted: true }`.

### 11.6 Scoring rules (unchanged from v1, configurable)

- +1 per correct answer, 0 for wrong/blank; optional negative marking floored at 0 per section.
- Section % = correct ÷ served-in-section; overall % = total correct ÷ total served. Compare **unrounded**; store 2 dp.
- **ELIGIBLE**: overall ≥ `overallMinPercent` and 0 failed sections. **CONDITIONALLY_ELIGIBLE**: overall ≥
  `conditionalMinPercent` and failed ≤ `maxFailedSectionsForConditional`. Else **NOT_ELIGIBLE**. Failed section =
  section % < `sectionMinPercent`. Program override thresholds win when present.
- Port the v1 boundary-table tests (`packages/shared/scoring.test.js` in the old repo) to TypeScript unchanged.

### 11.7 Scheduled result release

1. `release_at` is set on the exam (validated `> last slot end`). A delayed BullMQ job `releaseResults:{examId}` is
   (re)scheduled on every change; a 1-minute safety sweep also triggers overdue releases.
2. At release: one transaction sets all `results.status = released` (disqualified → released as a disqualification
   notice), `exams.status = results_released`, inserts a `result_releases` row, writes the audit log.
3. Queues one `sendEmail` job per candidate. By default the email contains **no score**, only "Your result is
   available — sign in" (keeps scores off mail servers, nothing to spoof). Option: include a summary if the Dean enables it.
4. Sending respects `EMAIL_RATE_PER_MIN`; retries ×5 with exponential backoff; final failures listed in the report.
5. Before `released`, `GET /candidate/result` returns 403 `RESULT_WITHHELD` with `releaseAt` — covered by a security test.

---

## 12. Anti-cheat system

> **Honest scope.** A normal browser cannot *block* OS screenshots, other apps or a second device. It can **detect**
> most attempts, and the server **penalizes** them. True blocking happens in **LAB** mode via Safe Exam Browser.
> The phone-camera-to-AI attack is only fully closed by LAB + supervision or REMOTE + webcam. Everything below is
> designed so **no attempt goes unrecorded**, and every penalty is decided by the server.

### 12.1 Security profiles (per exam)

| | **LAB** | **REMOTE** |
|:--|:--|:--|
| Client | Safe Exam Browser (Windows/macOS/iPadOS) | Any supported browser incl. Android Chrome |
| Blocking | OS-level: no app switching, screenshots, clipboard, other apps, VMs, remote desktop | In-page blocking (clipboard, context menu, shortcuts) |
| Detection | SEB key + all REMOTE detectors | All detectors in §12.2 |
| Webcam | Optional | Optional per exam (`webcam_required`) |
| Network | Optional IP allowlist (lab subnets) | Any |

### 12.2 Detection matrix (REMOTE; also active in LAB)

| # | Vector | Detector (candidate app, `features/integrity/`) | Event type | Default severity |
|:--|:--|:--|:--|:--|
| 1 | Tab switch / minimize | `visibilitychange` → hidden | `tab_hidden` | major |
| 2 | Window/app switch, AI desktop overlays, Android bubbles | `window.blur` + `document.hasFocus()` polled every 1 s | `focus_lost` (with duration) | major |
| 3 | Fullscreen exit | `fullscreenchange`; re-entry prompt | `fullscreen_exit` | major |
| 4 | Split screen / PiP / resize | `resize` + `visualViewport`; viewport < 85 % of screen | `viewport_shrunk` | major |
| 5 | Copy / cut / paste / drag / select-all | event listeners, blocked + logged | `clipboard` | minor |
| 6 | Right-click | `contextmenu` blocked | `context_menu` | minor |
| 7 | Screenshot keys | PrintScreen, Win+Shift+S, Cmd+Shift+3/4/5 (keyup), followed by focus loss | `screenshot_attempt` | major |
| 8 | Blocked shortcuts | Ctrl/Cmd+C/V/X/A/P/S/U/F, F12, Ctrl+Shift+I/J/C; **1–4/A–D allowed** | `blocked_key` | minor |
| 9 | DevTools | size-gap heuristic + `debugger` timing trap + console getter trap | `devtools` | severe |
| 10 | Extensions / AI page readers / overlays | **Trusted Types + strict CSP** (injected scripts can't run); `MutationObserver` flags nodes the app didn't create; shadow-root and iframe injection checks; known extension resource probes | `dom_injection` | severe |
| 11 | Automation | `navigator.webdriver`, CDP artifacts, headless signals, inhuman input timing | `automation` | critical |
| 12 | Virtual machine / remote desktop | WebGL renderer (`SwiftShader`, `VMware`, `VirtualBox`, `llvmpipe`), odd screen metrics | `vm_suspected` | flag only |
| 13 | Multiple devices / tabs | Single active socket per session; a second `hello` kicks the old socket; `device_id` change | `multi_device` | severe |
| 14 | IP / network change | Server compares IP/ASN between heartbeats | `network_change` | flag only |
| 15 | Second device / phone + AI (webcam) | MediaPipe face detector (no face > 5 s, > 1 face) and object detector (`cell phone`), head-pose "looking away" | `proctor_*` | major |
| 16 | Too-fast answering | Server: > 30 % of answers under 3 s; per-item time vs cohort | `fast_answers` | flag only |
| 17 | Collusion (post-exam) | Worker: identical wrong-answer patterns, synchronized timing, shared IP/subnet | `collusion_suspected` | flag only |
| 18 | Paper scraping | One-question delivery, rate limit on question fetch, sequential index rule | `scrape_suspected` | severe |
| 19 | Leaked screenshots | **Visible tiled watermark** (candidate code + session short id, low opacity) on every question + invisible per-session pixel pattern | (traceability) | — |

The browser reports events. The **server** recounts them from the event stream (client counters are never trusted),
appends them to the hash chain, recomputes risk, and applies the policy.

### 12.3 Safe Exam Browser (LAB)

- The Dean creates the SEB config from the `infra/seb/` template (allowed URL = exam origin, quit password, no
  screenshots/clipboard/other apps, VM detection on).
- The server stores the **Config Key**. SEB sends `X-SafeExamBrowser-ConfigKeyHash` =
  `SHA256(absoluteURL + ConfigKey)` on every request; the API recomputes and rejects mismatches with `SEB_REQUIRED`.
- Browser Exam Key check is optional (pins the SEB build).

### 12.4 Violation policy engine (`shared/domain/violationPolicy.ts`)

Admin/Dean configure it per exam (defaults shown):

```json
{
  "warnAfter": 1,
  "limits": { "tab_hidden": 3, "focus_lost": 3, "fullscreen_exit": 3, "viewport_shrunk": 3,
              "screenshot_attempt": 2, "devtools": 1, "dom_injection": 1, "multi_device": 1,
              "automation": 0, "proctor_no_face": 5, "proctor_multi_face": 2, "proctor_phone": 2 },
  "weights": { "minor": 0.5, "major": 2, "severe": 5, "critical": 100 },
  "terminateAtScore": 10,
  "onLimit": "terminate",
  "afterTerminate": "disqualify_pending_review",
  "focusLostGraceMs": 1500
}
```

Ladder: **warning** (modal showing the remaining allowance) → **final warning** → **auto-terminate** (session closed
with current answers) → **disqualified** (`disqualify_pending_review` lets a Dean confirm or clear; `disqualify` makes
it immediate). Risk level: low < 4 ≤ medium < 10 ≤ high. Every decision is an audit entry. Reviewers can overturn
with a note.

### 12.5 Disconnection handling

| Step | Rule |
|:--|:--|
| Detect | Server: no heartbeat for **15 s** → mark `offline_at` (Valkey key expiry + sweep). Client: `navigator.onLine`, WS close, failed acks |
| Record (client) | Offline log in IndexedDB: `{offlineAt, onlineAt, events[]}` chained with HMAC(sessionKey) |
| Reconnect | Client sends `hello` + `offline_log`. Server computes `serverGap = now − lastHeartbeat` |
| Decide | `gap = max(serverGap, clientGap)` (the client can only make it longer, never shorter). If `gap ≤ reconnect_limit_sec` → resume (`resumed`). Else → **disqualify** (`RECONNECT_WINDOW_EXCEEDED`), unless an admin allowed it from the live console |
| Cumulative | Optional `maxTotalOfflineSec` across the session (default off) |
| Timer | Keeps running while offline (exam time is not paused) |
| Expiry | If the deadline passes while offline, the session is finalized with saved answers (not disqualified) |

Admin/Dean set `reconnect_limit_sec` (default **120 s**) per exam.

### 12.6 Webcam proctoring (optional, REMOTE)

- Consent screen + camera test before start. No camera → cannot start when the exam requires it.
- MediaPipe models run in a Web Worker at 2 fps on 320×240 frames; only **flags** are sent as events.
- A snapshot (JPEG, 320×240, ~15 KB) is uploaded to R2 via presigned URL **every 60 s and on every flag**.
- Snapshots are deleted **90 days after result release** (`purgeRetention` job). Access is audited.

### 12.7 Integrity review

Console list of sessions by risk, with: event timeline, disconnects, per-question time chart, snapshot grid,
**AI explanation** (§14), and a decision `cleared / suspicious / disqualified` + note. Disqualified results are excluded
from merit lists and released as a disqualification notice.

---

## 13. Security architecture

Target: **OWASP ASVS 4.0 Level 2** for all staff and session endpoints.

### 13.1 Transport and headers

HTTPS only (Cloudflare TLS), HSTS, TLS 1.2+; `Content-Security-Policy` per origin (§5.4) with
`require-trusted-types-for 'script'`; `X-Content-Type-Options`, `Referrer-Policy: no-referrer`,
`Permissions-Policy` (camera only on the exam origin), `Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Resource-Policy: same-site`, `frame-ancestors 'none'`.

### 13.2 Authentication

argon2id (m=64 MiB, t=3, p=1); JWT (HS256 with a ≥ 32-byte secret, or EdDSA), 15-min access, `aud`/`iss` checks;
refresh rotation + reuse detection; staff TOTP mandatory; login lockout; OTPs hashed; constant-time comparisons;
generic auth errors.

### 13.3 Authorization

Single policy module (§3.3), checked in route `preHandler`s **and** inside services for scoped queries (every staff
query filters by scope). The policy matrix test covers every role × action. Postgres RLS deny-by-default is the last line.

### 13.4 Exam channel integrity

- Session key → HMAC on every WS/REST state message; `seq` strictly increasing; replays rejected.
- Note: the candidate's own browser holds the key, so HMAC stops third parties and replays, not the candidate.
  Candidate tampering is neutralized by **server authority** (server time, server counts, server scoring), not by
  client secrets.

### 13.5 Data protection

- Secrets (AI key, SMTP password, TOTP secrets, session keys) encrypted with AES-256-GCM using `APP_ENCRYPTION_KEY`;
  key rotation CLI.
- Answer keys: separate table, never selected by candidate code paths; response schemas without key fields; a
  **secrecy test suite** scans every candidate-reachable response.
- PII minimization; candidates can request their data; retention job (sessions/events 1 year after release,
  snapshots 90 days, results 5 years — configurable).
- Logs redact emails, phones, tokens, OTPs (pino redact paths).

### 13.6 Audit log

Every staff write and every penalty: actor, action, entity, diff, IP, time. Rows are hash-chained
(`hash = SHA256(prev_hash ‖ canonical_json(row))`). The worker anchors the latest hash hourly to R2
(`audit_anchors`), so tampering — even by a database admin — is detectable by `pnpm audit:verify`.

### 13.7 Abuse protection

Rate limits (Valkey store): login 10/min/IP, OTP 5/10 min/user, register 5/h/IP, question fetch 60/min/session,
AI 30/h/user. Optional **Cloudflare Turnstile** (free) on sign-up/login. Upload size limits + MIME sniffing; CSV parsed
in the worker with row limits.

### 13.8 Supply chain and infrastructure

Pinned deps + lockfile, Renovate, `pnpm audit` and Trivy in CI (fail on high/critical), SBOM per image, distroless or
`node:24-alpine` non-root images, read-only root FS, `no-new-privileges`, only Caddy publishes ports, internal Docker
network for everything else, secrets via Docker secrets/env files with `600` perms, no default credentials.

### 13.9 Security tests (mandatory, CI)

Answer-key secrecy · withheld-result secrecy · policy matrix · refresh reuse detection · lockout without enumeration ·
seq replay rejection · SEB key verification · violation policy thresholds · reconnect window boundary (limit − 1 s,
limit, limit + 1 s) · audit chain verification · CSP present on every HTML response · rate limits.

---

## 14. AI integration

### 14.1 Provider configuration

Admin → Settings → AI: **base URL**, **API key** (encrypted at rest, never returned after save — shown as `••••last4`),
**model per task** (`generation`, `insights`, `ask`, `integrity`, `embedding`), temperature, max tokens, monthly
token budget, "Test connection" button. Works with any OpenAI-compatible endpoint (hosted providers, routers, or a
local Ollama/vLLM). All calls are made **by the API/worker, never by the browser**.

### 14.2 Features

| ID | Feature | Behavior |
|:--|:--|:--|
| AI-01 | **Question generation** | Faculty Member picks section, difficulty, topic, count → model returns JSON (validated by Zod; one retry on invalid) → saved as **draft** tagged `ai_generated`. The normal review workflow applies. Duplicate check runs automatically |
| AI-02 | **Improve / validate a question** | Checks ambiguity, single correct answer, distractor quality, grammar; suggests edits shown as a diff |
| AI-03 | **Bank recommendations** | From bank health + item stats: "Need 34 more hard LOGIC questions", "Q-1182 has discrimination < 0.1 — revise" |
| AI-04 | **Embeddings** | Each question embedded (`embedding` model) → pgvector for duplicates and "similar questions" |
| AI-05 | **Dashboard insights** | Worker summarizes aggregate stats (no PII) into 3–5 plain-language insights per scope, cached per exam/scope |
| AI-06 | **Ask the data** | Natural-language question → model writes **one SELECT** over whitelisted analytics views (schema given in the prompt) → validated (SQL parser: single SELECT, allowed views only, LIMIT ≤ 1000) → executed as `ai_reader` with a 5 s timeout → table + optional chart + short explanation. The SQL is shown to the user |
| AI-07 | **Integrity explanation** | Session timeline + counts + flags → short reviewer-facing explanation and suggested decision. **Advisory only**; a human decides |

### 14.3 Guardrails

- Prompt-injection safe: question text and candidate data are passed as **data** in delimited blocks; system prompts
  tell the model to ignore embedded instructions; outputs are schema-validated; AI never writes anything except drafts.
- No candidate PII is sent to the provider (analytics uses aggregates; integrity uses an anonymous session code).
- Every call is logged in `ai_jobs` with tokens and estimated cost; budget cap enforced; per-user rate limits.
- Provider failures degrade gracefully (features show "AI unavailable"); nothing in the exam path depends on AI.

---

## 15. UI/UX and design system

### 15.1 Direction

**Modern, professional, friendly.** Clean neutral surfaces, generous spacing, crisp Inter typography, one confident
brand color, subtle depth (soft shadows, 1 px borders) instead of heavy gradients, purposeful motion (150–250 ms).
The **exam screen is calm and distraction-free**: no animation beyond state changes, large tap targets, high contrast.

### 15.2 Token architecture (style can change without rewriting screens)

```
client/ui/src/tokens/
  primitives.css      # raw palette (blue/teal/slate/…), radii, spacing, shadows, durations
  semantic.css        # --background --foreground --surface --surface-raised --border --muted
                      # --primary --primary-foreground --accent --success --warning --danger
                      # --ring --radius --density --shadow-card --motion-scale
  themes/
    modern.css        # [data-style="modern"]  — default
    institutional.css # [data-style="institutional"]
  modes.css           # [data-theme="light"|"dark"] overrides of semantic tokens
```

- Components reference **semantic tokens only** (lint rule: no raw hex or palette classes in `client/*`).
- Switching institutional ↔ modern = change `data-style` (radius, density, shadows, palette, type scale).
- Dark/light/system toggle persisted per user (localStorage in try/catch) and applied before first paint (no flash).
- Brand primary color configurable in Settings (contrast auto-checked ≥ 4.5:1).

### 15.3 Layouts

- **Candidate:** top bar (logo, theme toggle, account), centered content max 720 px. Exam layout = header (section
  tabs, timer, status), question card, footer (prev / flag / clear / next), slide-over question grid on mobile,
  side panel on desktop.
- **Console:** collapsible sidebar (role-filtered nav), top bar with **command palette (⌘K)**, breadcrumbs, scope
  switcher (faculty/department), data tables, filter chips, empty states with clear next actions.

### 15.4 Key screens

Candidate: landing · sign-up · verify email · login · dashboard · pre-check · instructions + declaration · exam ·
reconnect screen · warning modal · submitted · result.
Console: home (role dashboard) · questions (my drafts / all) · question editor (live preview, AI assist) · review queue
· exams list · exam builder (stepper: basics → sections → thresholds → security → release → preflight) · **live
console** · integrity review · results & merit lists · release center · analytics · ask the data · users & invites ·
org units · settings (general, email, AI, branding) · audit log · system health.

### 15.5 UX rules

- Mobile-first; flawless at 360 / 768 / 1280 px; no horizontal scroll.
- WCAG 2.2 AA: keyboard everywhere, visible focus ring, labels, `aria-live` for timer milestones and warnings,
  contrast in both modes, touch targets ≥ 44 px on the exam screen.
- Every interactive element has a stable `id` / `data-testid`.
- Skeletons for loading, optimistic UI for answers, clear error states with retry.
- Candidate bundle budget: **≤ 180 KB gzip** initial JS; LCP < 2.5 s on Fast 3G at 360 px.
- Low-bandwidth mode toggle (no motion).

---

## 16. Delivery plan and task list

**Phases:** P0 Foundation (week 1) → P1 Core (weeks 2–3) → P2 Exam & integrity (weeks 3–4) → **MVP release (end of
week 4)** → P3 Advanced (weeks 5–6) → P4 Hardening & launch (week 7).

**Lanes** run in parallel: **I** infra · **B** backend · **F** frontend · **Q** quality. Tasks with a dependency run
in order. Each task = one agent session and ends with tests green + docs updated. Mark done by appending ✅ to the ID.

### P0 — Foundation (week 1)

| ID | Lane | Task | Depends | Done when |
|:--|:-:|:--|:--|:--|
| R-001 | I | Monorepo scaffold: pnpm, Turborepo, `shared/config` (tsconfig strict, ESLint, Prettier, Vitest presets), Husky, commitlint | — | `pnpm lint typecheck test build` pass on empty apps |
| R-002 | I | Docker Compose (dev profile): api, worker, valkey, local postgres (dev primary), mailpit, caddy; multi-stage non-root Dockerfiles | R-001 | `docker compose --profile dev up` serves hello pages + `/health` |
| R-003 | I | CI: lint, typecheck, unit, integration (Testcontainers), build, Trivy, SBOM, push images to GHCR | R-001 | CI green on PR |
| R-004 | B | `server/db`: Drizzle schema for all §8.1 tables, migrations, enum/check constraints, seed (org units, sections; admin via CLI) | R-001 | Migrations up/down on Postgres with pgvector |
| R-005 | I | Supabase setup doc + SQL: `app` schema, roles (`app_owner`, `app_rw`, `ai_reader`, `replicator`), RLS deny-all, Data API off, pgvector; decide replication connectivity (IPv6 / IPv4 add-on / dump fallback) | R-004 | Script applies cleanly; checklist in `docs/runbooks/supabase.md` |
| R-006 | B | API skeleton: config (Zod env), plugins (db, valkey, security headers, CORS, rate limit, errors, zod, metrics, logging), `/health`, `/ready` | R-002 | Integration tests for health/ready + error envelope |
| R-007 | B | `shared/domain`: port **scoring**, **risk**, **shuffle** from v1 to TS (+ all v1 tests); add `ranking`, `paper` builder, `violationPolicy`, `policy` (RBAC) with matrix tests | R-001 | ≥ 95 % coverage on domain |
| R-008 | F | `client/ui`: tokens (§15.2), modern + institutional presets, light/dark/system, base shadcn components (button, input, select, dialog, sheet, table, tabs, badge, card, toast, skeleton, command), layout shells | R-001 | Gallery page renders both styles × both modes, axe clean |
| R-009 | F | `shared/schemas` + `client/api-client`: shared Zod contracts, typed fetch client (silent refresh, `serverTime` offset, error envelope), TanStack Query setup | R-006 | Unit tests for refresh + clock sync |

### P1 — Core (weeks 2–3)

| ID | Lane | Task | Depends | Done when |
|:--|:-:|:--|:--|:--|
| R-010 | B | Auth: register, email OTP, login, lockout, refresh rotation + reuse detection, logout, forgot/reset, `/me` (F-AUTH-01…05) | R-006, R-004 | Integration tests incl. reuse + no enumeration |
| R-011 | B | Staff: invitations, TOTP 2FA setup/verify/recovery, admin CLI, users CRUD with scope rules, audit log writes (F-AUTH-06…09, F-AD-01) | R-010, R-007 | Policy matrix integration test |
| R-012 | B | Email service: Nodemailer drivers (smtp/console), React Email templates (OTP, invite, reset, result available), `sendEmail` worker job with retries | R-006 | Mailpit receives every template in dev |
| R-013 | B | Org units + programs CRUD, public program list (F-AD-02) | R-011 | Tests |
| R-014 | F | Candidate app: landing, sign-up, verify email, login, forgot/reset, dashboard shell, theme toggle | R-008, R-009, R-010 | Playwright: sign-up → verify → dashboard |
| R-015 | F | Console app: login + 2FA, role-aware shell (sidebar, ⌘K, scope switcher), users & invitations, org units pages | R-008, R-009, R-011 | Playwright: invite → accept → login with 2FA |
| R-016 | B | Questions: CRUD, versioning, workflow transitions with scope checks, reviews, comments, CSV import (dry-run, report) in the worker (F-QB-01…06, 08) | R-011 | Transition table test (every allowed/forbidden move per role) |
| R-017 | F | Console: question list (filters, TanStack Table), editor with live preview + image upload, review queue, review panel with comments, CSV import modal | R-015, R-016 | Playwright: faculty → head → dean approval |
| R-018 | B | Exams: CRUD, slots, thresholds + overrides, security profile, violation policy, reconnect limit, release time, preflight, publish/close, structural lock (F-EX-01…08) | R-016 | Tests for lock + preflight |
| R-019 | F | Console: exam builder stepper, exam list/detail, preflight report | R-017, R-018 | Playwright: create + publish exam |
| R-020 | B | Candidate exam registration + slot selection + dashboard API (F-EX-05, F-TS-01) | R-018 | Tests |

### P2 — Exam engine and integrity (weeks 3–4)

| ID | Lane | Task | Depends | Done when |
|:--|:-:|:--|:--|:--|
| R-021 | B | Session start (all checks, paper builder, session key, Valkey warm), one-question delivery, **answer-key secrecy suite** (§11.1–11.2) | R-020, R-007 | Secrecy suite scans every candidate route |
| R-022 | B | WebSocket exam channel: hello/answer/flag/nav/event/hb, HMAC + seq, ack, single-socket rule, REST fallback; Valkey hot state; `flushSessions` job (§5.3, §10.3) | R-021 | Integration: a 60 s network cut loses nothing |
| R-023 | B | Submit / expiry sweep / terminate → scoring → `withheld` result (§11.5) | R-022 | Tests incl. deadline + grace boundary |
| R-024 | B | Integrity engine: server recount from events, hash-chained `session_events`, violation policy enforcement (warn/terminate/disqualify), risk scoring, policy push to the client (§12.2, §12.4) | R-022, R-007 | Threshold tests per event type |
| R-025 | B | Disconnect handling: offline detection, offline log verification, reconnect decision, `disconnects` table, admin allow-reconnect (§12.5) | R-024 | Boundary tests at limit −1 s / limit / +1 s |
| R-026 | F | Candidate exam UI: pre-check, instructions + declaration, exam layout, question card, grid, timer with clock sync, WS autosave client + IndexedDB queue, reconnect screen, warning/terminated modals, submit dialog, submitted page (F-TS-02…09) | R-014, R-022 | Playwright full exam at 360 px + desktop |
| R-027 | F | Integrity detectors #1–#14, #18–#19 (§12.2) + watermark + violation reporter + fullscreen flow + iOS fallback | R-026, R-024 | Unit test per detector; Playwright: tab switch → warning → terminate |
| R-028 | B | Live console backend: console WS channel (Valkey pub/sub fan-out across replicas), counters, alert feed, warn/terminate/extend/allow-reconnect + audit (F-LC-*) | R-024, R-025 | Test with 2 api replicas |
| R-029 | F | Console: live console page (table, alerts, actions) | R-019, R-028 | Playwright: terminate from console reaches the candidate |
| R-030 | B | Results: merit ranking, scoped results list, CSV export, recompute with history, candidate result endpoint (403 before release) (F-RS-01…04, 08, 09) | R-023 | **Withheld-result secrecy test** |
| R-031 | B | Scheduled release: delayed job + safety sweep, release transaction, rate-limited email fan-out, delivery report, postpone/reschedule (F-RS-05…07, §11.7) | R-030, R-012 | Test: 1,000 seeded candidates released, report accurate |
| R-032 | F | Console: integrity review page (timeline, disconnects, time-per-question chart, decision), results & merit lists, release center; candidate result page | R-029, R-030, R-031 | Playwright: release → candidate sees result |
| R-033 | B | Analytics endpoints + materialized views, scoped (F-AN-01…03) | R-030 | p95 < 1 s on 30k seeded results |
| R-034 | F | Console: role dashboards + analytics page (charts, filters) | R-032, R-033 | Visual check in both themes |
| R-035 | I | Prod compose profile: Caddy with real domains + CSP per origin, Supabase `DATABASE_URL`, R2, secrets, resource limits, health checks, restart policies, one-shot `migrate` container | R-002, R-005 | Staging deploy runs a full exam |
| R-036 | I | Backup layer 3: dump/encrypt/upload/retention + weekly `verify.sh` restore test (§9) | R-035 | Restore drill documented and passing |
| R-037 | Q | **MVP gate:** E2E suite (J1 candidate, J2 question workflow, J3 exam ops + live console, J4 release), security suite, k6 smoke (500 concurrent) | R-026…R-036 | All green → tag `v0.1.0` (MVP) |

### P3 — Advanced (weeks 5–6)

| ID | Lane | Task | Depends | Done when |
|:--|:-:|:--|:--|:--|
| R-040 | B | AI provider settings (encrypted key, model per task, test, budget), `ai_jobs`, worker `aiTask` (§14.1, §14.3) | R-037 | Works against a hosted provider and a local Ollama |
| R-041 | B+F | AI question generation + improve + embeddings + duplicate detection + similar questions (AI-01, 02, 04, F-QB-07) | R-040 | Generated drafts pass Zod; duplicates flagged |
| R-042 | B+F | AI bank recommendations + item statistics job + bank health view (AI-03, F-QB-09, 10, F-AN-05) | R-041 | — |
| R-043 | B+F | AI dashboard insights + **Ask the data** with SQL guard + `ai_reader` (AI-05, 06) | R-040, R-033 | Guard rejects non-SELECT, unknown views, missing LIMIT |
| R-044 | B+F | AI integrity explanation on the review page (AI-07) | R-040, R-032 | — |
| R-045 | B+F | **SEB LAB mode**: config template, Config Key verification, IP allowlist, lab seat assignment (§12.3) | R-037 | Real SEB client test on Windows |
| R-046 | B+F | **Webcam proctoring**: consent, camera check, MediaPipe worker, flags → events, R2 snapshots, review grid, retention (§12.6, detector #15) | R-037 | Works on a mid-range Android at 2 fps |
| R-047 | B+F | Optional `render_mode = image` (Satori/resvg server render with baked watermark) | R-037 | Toggle per exam |
| R-048 | B | Collusion + fast-answer analysis job after exam close (detectors #16–#17) | R-037 | A seeded colluding pair is flagged |
| R-049 | I | Backup layer 2: local replica subscription, schema-parity check, `replicaHealth` job, failover runbook (§9) | R-036 | Failover drill: app on the replica in < 10 min |
| R-050 | I | Monitoring profile: Prometheus, Grafana dashboards (API, WS sessions, queue depth, replica lag, backups), Loki + Alloy, Uptime Kuma, email alerts | R-035 | Dashboards live on staging |
| R-051 | B | Audit log anchoring to R2 + `audit:verify` CLI (§13.6) | R-037 | Tamper test detected |

### P4 — Hardening and launch (week 7)

| ID | Lane | Task | Depends | Done when |
|:--|:-:|:--|:--|:--|
| R-060 | Q | Load test (k6): 2,000 concurrent sessions, WS + autosave, submit storm at the deadline, release of 30k results | P3 | §18.3 targets met |
| R-061 | Q | Security review: ASVS L2 checklist, dependency audit, header scan, auth/session/secrecy pen test, fix findings | P3 | No high/critical open |
| R-062 | Q | Accessibility + performance pass (axe, Lighthouse, bundle budgets, 360 px) | P3 | Budgets met |
| R-063 | I | Production deploy: Supabase Pro, DNS, TLS, backups verified, exam-day runbook, rollback plan | R-060, R-061 | Dry-run exam with 50 real users |
| R-064 | Q | Pilot exam with one department; collect feedback; fix list | R-063 | Tag `v1.0.0` |
| R-072 | I | Native services, Pages and Supabase (built, gated) | R-060, R-061 | Independent suites, authorized staging, recovery and cutover checks in [plan](plans/R-072.md) |

---

## 17. Docker, deployment and scaling

Current target: [native release and rollback](runbooks/deploy.md). The following Compose reference is historical.

### 17.1 Compose services

| Service | Image | Profile | Notes |
|:--|:--|:--|:--|
| `caddy` | `infra/docker/web.Dockerfile` (Caddy + both built SPAs) | dev, prod | The only service with public ports 80/443 |
| `api` | `infra/docker/api.Dockerfile` | dev, prod | Stateless; `--scale api=N` |
| `worker` | `infra/docker/worker.Dockerfile` | dev, prod | Scales independently |
| `migrate` | api image, one-shot | prod | Runs migrations on primary + replica before api starts |
| `valkey` | `valkey/valkey:8` | dev, prod | AOF on, `maxmemory-policy noeviction`, password |
| `backup` | `infra/docker/backup.Dockerfile` (pg_dump + zstd + age + rclone, cron) | prod | Writes `/backups` + R2 |
| `mailpit` | `axllent/mailpit` | dev | Email UI at :8025 |
| `prometheus` `grafana` `loki` `alloy` `uptime-kuma` | official images | monitoring | |

Networks: `edge` (caddy) and `internal` (everything else, no published ports). Volumes: `valkey-data`,
`replica-data`, `backups`, `caddy-data`, `grafana-data`.

### 17.2 Commands

```bash
pnpm install
cp .env.example .env                       # fill in secrets
docker compose --profile dev up -d         # local stack
pnpm db:migrate && pnpm --filter api cli create-admin
pnpm dev                                    # apps with HMR against the dev stack

# production (single host)
docker compose -f infra/compose/docker-compose.yml -f infra/compose/docker-compose.prod.yml \
  --profile prod up -d --scale api=3 --scale worker=2
```

### 17.3 Scaling path

| Load | Setup |
|:--|:--|
| Pilot (≤ 500 concurrent) | 1 host (4 vCPU / 8 GB), api×2, worker×1, Supabase free/Pro |
| University exam (2,000–5,000 concurrent) | 1–2 hosts (8 vCPU / 16 GB), api×4–6, worker×2–3, Supabase Pro (bigger compute add-on during windows) |
| Beyond | Same images on **Docker Swarm** or **Kubernetes** (Helm chart later); Valkey Sentinel or managed; Supabase read replica for analytics |

Why it scales: stateless API, WS fan-out through Valkey pub/sub (no sticky sessions), batched DB writes, one-question
delivery (small payloads), static SPAs cacheable at the edge (optional Cloudflare CDN in front of Caddy).

### 17.4 Environments

`dev` (local compose, local Postgres) · `staging` (prod compose, Supabase free project) · `production` (prod compose,
Supabase Pro). Promotion by image tag.

---

## 18. Testing and quality gates

### 18.1 Test layers

| Layer | Tool | Scope |
|:--|:--|:--|
| Unit | Vitest | `shared/domain` (≥ 95 %), schemas, client hooks, detectors |
| Integration | Vitest + Fastify `inject` + **Testcontainers** (Postgres + Valkey) | Every route, workflows, jobs |
| E2E | Playwright (+ axe) | J1 candidate exam · J2 question approval · J3 exam ops + live console · J4 release · mobile 360 px |
| Load | k6 | §18.3 |
| Security | Dedicated suites (§13.9) | Every PR |

### 18.2 Definition of Done (every task)

1. The task's "Done when" is met and demonstrated by a test.
2. `pnpm lint typecheck test` green; E2E for touched journeys green.
3. No `any` without a comment, no manual memoization, no raw colors in apps.
4. Every interactive element has an `id`/`data-testid`.
5. Docs updated in the same change (`docs/`, task status in §16, OpenAPI regenerated).
6. Conventional Commit citing the task ID (e.g. `feat(sessions): websocket autosave [R-022]`).

### 18.3 Non-functional targets

| Metric | Target |
|:--|:--|
| Autosave / WS ack p95 | < 150 ms at 2,000 concurrent sessions |
| REST p95 (candidate) | < 300 ms; analytics < 1 s |
| Deadline submit storm | 2,000 submits within 30 s, no errors |
| Release | 30,000 results flipped < 10 s; emails within provider limits, none lost |
| Availability in exam window | ≥ 99.5 % |
| Candidate initial JS | ≤ 180 KB gzip; LCP < 2.5 s on Fast 3G |
| Data loss on host crash | ≤ 10 s of answers (tunable) |

---

## 19. Observability and operations

- **Logs:** pino JSON → Alloy → Loki; request id + session id correlation; PII redaction.
- **Metrics:** HTTP latency, WS connections, active sessions, autosave lag, queue depth/failures, emails sent/failed,
  replica lag, backup age, AI tokens.
- **Dashboards:** "Exam day" (live counts, errors, latency, offline candidates), "Infrastructure", "Backups & replica".
- **Alerts (email):** API 5xx > 1 %, WS ack p95 > 500 ms, queue backlog > 1,000, replica lag > 60 s, backup older than
  26 h (2 h in a window), disk > 80 %.
- **Runbooks (`docs/runbooks/`):** exam-day checklist, failover to replica, restore from dump, rotate secrets,
  reschedule release, mass-disconnect incident (e.g. ISP outage → bulk allow-reconnect from the live console).

---

## 20. Environment variables

```bash
# core
NODE_ENV=production
APP_ORIGIN_CANDIDATE=https://exam.example.edu
APP_ORIGIN_CONSOLE=https://console.example.edu
API_ORIGIN=https://api.example.edu
APP_ENCRYPTION_KEY=            # 32-byte base64 (AES-256-GCM)
JWT_SECRET=                    # ≥ 32 bytes
COOKIE_SECRET=

# database (Supabase)
DATABASE_URL=                  # Supavisor transaction pooler (api/worker), prepare=false
DATABASE_DIRECT_URL=           # direct/session connection (migrations)
REPLICA_DATABASE_URL=          # optional external replica (no local one exists; see R-049)
REPLICATION_SOURCE_URL=        # direct connection for the subscription (replicator role)

# valkey
VALKEY_URL=redis://:password@valkey:6379
FLUSH_INTERVAL_MS=10000

# question images (R-047)
RENDER_WORKERS=                # worker threads rendering render_mode=image PNGs; default usable CPUs (cgroup-aware) - 1, 0 = inline, empty = default
RENDER_QUEUE_MAX=              # image renders allowed to wait for a worker; default 200, beyond that 503 RATE_LIMITED + Retry-After

# storage (Cloudflare R2)
S3_ENDPOINT=
S3_REGION=auto
S3_BUCKET=
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=

# email
EMAIL_DRIVER=smtp              # smtp | console
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASS=
EMAIL_FROM="DIU Admission <no-reply@example.edu>"
EMAIL_RATE_PER_MIN=60

# backups
BACKUP_AGE_RECIPIENT=          # public key; the private key is kept offline
BACKUP_RETENTION_DAILY=30
BACKUP_RETENTION_MONTHLY=12

# optional
TURNSTILE_SECRET=        # API: when set, register/login/forgot need a valid Turnstile token (fail closed)
TURNSTILE_SITE_KEY=      # public site key, built into both SPAs (VITE_TURNSTILE_SITE_KEY); empty = no widget
TURNSTILE_ORIGIN=        # https://challenges.cloudflare.com when SITE_KEY is set (web CSP)
SENTRY_DSN=
```

AI provider settings live **in the database** (encrypted) and are edited from the console, not in env.

---

## 21. Agent instructions

1. **One task per agent session.** Read §2, the sections the task's feature IDs point to, and §18.2. Don't read the
   whole plan unless the task is cross-cutting.
2. **Order:** follow `Depends`. Parallelize across lanes (I/B/F/Q) once dependencies are met.
3. **Contracts first:** any API change starts in `shared/schemas`; frontend and backend both import from there.
4. **Business rules live in `shared/domain`** (pure, no IO). Never duplicate scoring/risk/policy logic in apps.
5. **Never** send `is_correct`/explanations to candidate routes; never return a `withheld` result to a candidate.
   These have tests — keep them green.
6. **React Compiler:** no `useMemo`, `useCallback`, `React.memo`. Import routing from `react-router`.
7. **Styling:** semantic tokens only. No raw hex or palette classes in `client/*`.
8. **Security:** validate every input with Zod, authorize with `policy.ts`, audit every staff write.
9. **Done = §18.2.** Mark the task ✅ in §16 in the same commit.
10. Stop and ask the project lead when a task needs a product decision not covered here.

Suggested agent mapping: infra → `devops`; backend → `backend-dev`; frontend → `frontend-dev`; quality →
`test-engineer`; security-sensitive diffs (auth, sessions, integrity, results, release) reviewed by `reviewer-pro`.
These agent definitions live in this (v1) repo's `.claude/agents/`; copy them into the new repo and update their context paths
to point at this plan.

---

## 22. Risks and limits

| Risk | Impact | Mitigation |
|:--|:--|:--|
| A browser can't block phone-camera + AI in REMOTE | Some cheating undetectable without webcam | LAB for high-stakes slots; webcam option; one-question delivery; watermark; large bank; timing/collusion analytics |
| Supabase free limits (500 MB, pauses after 7 idle days, no backups) | Outage or data growth | Free for dev/staging only; **Pro for live exams**; our own dumps + replica |
| **Free email limits** (Brevo free ≈ 300/day, Gmail SMTP ≈ 500/day) | 30k OTPs/result notices can't go out on free tiers | Pluggable driver; use **Amazon SES** (~US$0.10 per 1,000) or a paid Brevo month during registration/release; the portal unlocks regardless of email |
| Replication needs a direct (often IPv6) connection | Layer 2 may not connect | IPv4 add-on or 15-min dump fallback (§9) |
| False positives (e.g. a notification steals focus) | Unfair termination | `focusLostGraceMs`, warnings before penalties, `disqualify_pending_review` default, allow-reconnect from the live console, human review |
| ISP-wide outage during an exam | Mass disqualification | Bulk allow-reconnect in the live console; runbook; per-exam reconnect limit |
| Android/iOS fullscreen differences | Detector noise | iOS: fullscreen check skipped and logged; rely on visibility/focus |
| Single Docker host failure | API downtime (data safe in Supabase) | Two hosts behind DNS/LB on exam days; portable images; runbook |
| AI cost / provider outage | Budget, features unavailable | Budgets, caching, graceful degradation; the exam path has no AI dependency |
| Bank too small → leakage | Questions memorized | Preflight requires ≥ 10× served per section/difficulty; exposure-aware sampling |

Prices and free-tier limits above are as last known; re-check the providers' pages before committing budget.

---

## 23. Future roadmap

- SMS (BD gateway, e.g. SSL Wireless / BulkSMSBD) for OTP and result notices — the driver slot already exists.
- Advanced live console: live snapshot wall, candidate messaging, invigilator role for labs.
- ID-photo face match at start (impersonation).
- Adaptive / IRT-calibrated testing using item statistics.
- Per-program sections and weighting.
- Kubernetes Helm chart; multi-region failover.
- Self-service candidate data export and a retention dashboard.

---

## 24. What to port from v1

| From (this repo) | To (new repo) | Note |
|:--|:--|:--|
| `packages/shared/scoring.js` + tests | `shared/domain/scoring.ts` | Keep the boundary-table tests verbatim |
| `packages/shared/risk.js` + tests | `shared/domain/risk.ts` | Extend with the event types and weights in §12.4 |
| `packages/shared/shuffle.js` + tests | `shared/domain/shuffle.ts` | Inject `crypto.randomInt` |
| `packages/shared/constants.js` | `shared/domain/constants.ts` | Sections, eligibility, statuses |
| `packages/shared/schemas/*` | `shared/schemas/*` | Upgrade to the new contract |
| `src/data/mockQuestions.js` | `server/db/seed/questions.ts` | Dev seed only (status `approved`) |
| `src/lib/constants.js` `PROGRAMS` | `server/db/seed/org.ts` | Faculties → departments → programs |
| `server/src/modules/auth/*` design | `server/api/src/modules/auth/*` | Same rotation/reuse/lockout logic, now in TS |
| `context/13-srs.md`, `context/14-…`, `context/18-…` | reference only | This plan supersedes them |

---

*End of rebuild plan.*
