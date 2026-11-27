# Idea Summary (Dense)

## Project

**DIU Admission: A Centralized Aptitude Examination and Proctoring Platform for Daffodil International University**

A single, university-wide admission aptitude examination platform for Daffodil International University (DIU). It
replaces per-department, paper-and-OMR admission testing with one centralized, server-authoritative online exam that
every applicant to every program sits, with integrity evidence attached to every session and results released to all
candidates at one scheduled instant.

Deliverable type: final-year undergraduate (B.Sc.) project report for the Department of Information Technology &
Management (ITM), Faculty of Science and Information Technology, DIU. The report documents a *built, deployed and
tested* system — it is not a proposal.

## The problem

DIU admits applicants to **13 programs** across **5 faculties** and **13 departments**. Admission aptitude testing is
run per department, on paper or with ad-hoc online forms. This creates four concrete failures:

1. **No comparable score.** Two departments testing with different papers cannot be ranked against each other, so a
   candidate who applies to two programs cannot be placed on a common scale and no university-wide merit list exists.
2. **No trustworthy timing or paper control.** A paper exam can be photographed and circulated between shifts; a
   general online form can be re-entered, refreshed, or answered by a second person with no record.
3. **No question governance.** Questions written by one teacher in one department are reused informally, with no
   review, no versioning and no evidence that the answer key is correct. There is no bank, so nothing is auditable.
4. **No integrity evidence.** When cheating is suspected there is no record to act on, and no consistent penalty. A
   decision to disqualify is taken on impression, not evidence.

An aptitude score that a university publishes must be defensible: same paper difficulty for everyone, timing the
candidate cannot move, a paper that never leaves the server in one piece, and an evidence trail behind every
suspicious session.

## The system

**Centralized, server-authoritative examination.** One exam definition is created once by the Dean or Admin — sections,
per-section question counts, difficulty mix, thresholds, security profile, reconnect limit, result release time — and
every candidate in the window sits a *different* paper drawn from the same governed bank under the same rules. The
server owns the clock, the paper, the score, the risk and the penalty. The browser only displays and reports.

**Three-stage question approval.** A Faculty Member writes a question (`draft`); the Department Head of that
department reviews it (`submitted` → `dept_approved` or `changes_requested`); the Dean gives final approval
(`approved`). Only `approved` questions can ever be selected into a served paper. Approved questions are **immutable**:
editing one creates a new version linked to the old, and the old version stays usable until the replacement is
approved, so a live exam is never disturbed. Every transition records actor, timestamp and comment.

**Server-built paper, one question at a time.** At exam start the server builds the served paper in one transaction
using the pure paper builder in `shared/domain`: per section it samples approved questions honouring the difficulty
mix, prefers the least-exposed questions in this exam, and shuffles both question order and option order per
candidate. The paper snapshot (question ids, version, option permutation) is stored. The whole paper is **never
downloadable in one response** — `GET /sessions/:id/questions/:index` returns exactly one question, without the
correct-answer flag and without the explanation; those fields physically do not exist in the response schema.

**Integrity: detect, record, then penalize on the server.** The candidate app runs 19 independent detectors
(`client/candidate/src/features/integrity/`) covering tab and window switching, fullscreen exit, split screen,
clipboard, context menu, screenshot key combinations, blocked shortcuts, DevTools, DOM injection by extensions or AI
page readers, automation signals, virtual machines, multiple devices, network change, optional webcam proctoring
(MediaPipe face and object detection for "no face", "multiple faces", "phone visible", "looking away"), abnormally
fast answering, post-exam collusion patterns and paper scraping. The browser **reports** events; the **server**
recounts them from an append-only, hash-chained event stream (`session_events`), recomputes risk, and applies the
admin-set violation policy (warn → terminate → disqualify). Client counters are never trusted.

**Hybrid security profiles.** Per exam, the Dean chooses `LAB` (Safe Exam Browser required, with an optional IP
allowlist for campus labs, giving operating-system-level lockdown of screenshots, app switching and the clipboard) or
`REMOTE` (any browser including Android Chrome, where blocking is in-page and the strategy is detect-and-penalize).
The report states this scope honestly: a normal browser cannot *prevent* a second device; it can record every attempt,
and LAB mode plus supervision is what closes that gap.

**Disconnect tracking with an admin-set reconnect window.** Every gap between heartbeats is recorded with both the
server-observed and the client-reported duration. Inside the window the candidate resumes on any device; outside it,
the session is disqualified. The exam clock never pauses — the time keeps running while the candidate is offline.

**Scheduled mass result release, never an instant result.** Scoring happens on the server at submit or expiry and the
result is stored with status `withheld`. No candidate-facing endpoint will return a withheld result — this is enforced
by the integration suite. At the release instant set by the Dean/Admin, a worker flips every result to `released` in a
single transaction, unlocks the portal, and queues one email per candidate. The default email carries no score, only
"your result is available — sign in", so scores never sit in a mailbox to be spoofed.

**Live console and analytics.** Staff watch a real-time table of active sessions (candidate, program, status,
progress, time left, risk level, violation count), receive a filtered alert feed, and can warn, terminate, extend time
or grant a reconnect beyond the limit — every action audited. Analytics reports registration, completion,
eligibility split, section averages, score distribution and per-program tables, scoped by the viewer's role
(university Dean sees all, faculty Dean sees their faculty, Department Head sees their department), on top of five
refreshed materialized views.

**AI, server-side only.** An admin sets an OpenAI-compatible base URL, API key and a model per task (generation,
insights, ask, integrity, embedding). AI drafts questions (saved as `draft` — the normal review workflow still
applies), improves and validates questions, explains integrity flags, and answers natural-language questions over the
analytics data. No AI call is ever made from the browser.

## Technology

- **Frontend:** React 19 + React Compiler, Vite, React Router 7 (SPA), Tailwind CSS v4, shadcn/ui on Radix, TanStack
  Query v5, Zustand, react-hook-form + Zod, Recharts (console only, lazy), Motion, self-hosted Inter/JetBrains Mono.
  Two apps: `client/candidate` (tiny, locked down, strict CSP) and `client/console` (richer staff app) — separate
  origins so cookies and CSP are isolated.
- **Backend:** Node.js 24 LTS, Fastify 5, Zod 4 with request **and response** schemas, `@fastify/websocket`, Drizzle ORM
  with postgres.js, argon2id, jose (JWT), otplib (TOTP), BullMQ on Valkey for jobs, Nodemailer + React Email.
- **Data:** Supabase Postgres (managed, off our host) + pgvector for duplicate detection; Valkey 8 for presence,
  heartbeats, the autosave buffer, rate limits, queues and pub/sub; Cloudflare R2 (S3 API) for backups, webcam
  snapshots, CSV imports and question images.
- **Shared contracts:** `shared/domain` is pure TypeScript with no IO (scoring, paper builder, ranking, violation
  policy, reconnect rules, RBAC policy); `shared/schemas` holds the Zod contracts used by all four packages, so the
  contract cannot drift between server and client.
- **Deployment:** everything in Docker Compose; Caddy as the edge (TLS, security headers, static SPAs, API reverse
  proxy); stateless API that scales horizontally; production runs the SPAs on Vercel, the database on Supabase and the
  API plus worker as Docker services on a cloud VM.
- **Quality gates:** Vitest unit and integration (Testcontainers, real Postgres + Valkey), Playwright end-to-end
  journeys with axe accessibility checks, k6 load tests, Trivy and `pnpm audit` in CI.

## Objectives

1. Analyse DIU's admission aptitude testing process and derive the requirements of one centralized platform that can
   serve every program.
2. Design and implement a governed question bank with a three-stage approval workflow and immutable versioned
   questions.
3. Design and implement a server-authoritative exam engine: server-built papers, one-question delivery, a clock the
   candidate cannot move, and autosave that survives a disconnect.
4. Design and implement a multi-vector integrity system that detects, records and penalizes cheating from the server,
   with evidence that survives review.
5. Design and implement scheduled mass result release with role-scoped analytics and merit lists.
6. Deploy the system, and verify it with automated tests, end-to-end journeys and load tests against stated
   non-functional targets.

## Expected outcomes

- A deployed REST + WebSocket API with a documented OpenAPI contract, role-based authorization and an audit log on
  every staff write.
- A candidate SPA and a staff console SPA, both released, accessible and theme-aware, working at 360 px.
- A working approval workflow from draft question to released result, demonstrated end to end.
- A test suite with measured counts and a stated, measured result for each non-functional target.
- A public deployment of the two SPAs, the database and the API.

## Non-negotiable constraints

- **Server authority.** Time, paper, score, risk and penalties are decided server-side.
- **Never leak the answer key.** No candidate-reachable response may carry `is_correct` or an explanation; no
  candidate endpoint may return a `withheld` result.
- **Every staff write is audited**, in a hash-chained table anchored hourly.
- **Honest scope.** Where the design cannot prevent something (a second device in `REMOTE` mode), the report says so
  and states what does cover it.
