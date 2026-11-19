# UX audit and redesign strategy (Phase 1–2)

Written 2026-11-19 from the source, not from assumptions. Input: the "master project prompt" (full UI/UX redesign).
Status: **discovery done, strategy proposed, nothing built.** Needs human decisions (see "Decisions needed").

## 1. What the product actually is

DIU Admission is a **centralized admission-test platform**: question bank, exam lifecycle, a proctored candidate exam
engine, scheduled result release, integrity review, analytics. It is **not** an application-form system. Spec:
[`rebuild_plan.md`](rebuild_plan.md) (§2 decisions D11 English only, D12 dark/light/system, D13 token-driven look).

Two apps (React 19, Vite, React Router 7, Tailwind 4, Radix via `packages/ui`):

| App         | Routes                                                                                                                                                                                                                                                                    |
| :---------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `candidate` | `/` landing (prerendered), `/login`, `/signup`, `/verify`, `/forgot`, `/reset`, `/dashboard`, `/exam/:id/precheck`, `/exam/:id`, `/submitted`, `/result`                                                                                                                  |
| `console`   | `/login`, `/accept-invite`, `/` home, `/questions[/new,/:id,/:id/edit]`, `/reviews`, `/exams[/new,/:id,/:id/edit]`, `/live`, `/integrity[/:id]`, `/results`, `/analytics`, `/ask`, `/users`, `/org`, `/settings`, `/audit`, `/health`, `/gallery` (role-gated by `can()`) |

Shared kit `packages/ui`: Button, Input/Select/Textarea/Checkbox/Field/Label, Card/Stat/PageHeader, Dialog/Sheet/Tabs,
Table (THead/TBody/TR/TH/TD), Alert/Badge/EmptyState/Skeleton/Spinner/Toaster, CommandPalette, ThemeToggle, Turnstile.
Tokens: `primitives.css` → `semantic.css` → `modes.css` + `themes/{modern,institutional}.css`. ESLint bans raw colors.

Roles (rebuild_plan §3): Admin → Dean → Department Head → Faculty Member → Candidate. Navigation comes from §3.3 and
`packages/domain/src/policy.ts` (`can('…')`), **not** from the prompt's role list.

## 2. Mismatches between the prompt and the product

| Prompt asks for                                                                       | Reality                                                                                                                                                                             | Handling                                                                                                                                                                          |
| :------------------------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Multi-step application (personal, academic, documents, review, submit, status)        | No application entity, no API, no document upload, no admit card, no application status. Sign-up collects name, email, phone, program, SSC/HSC GPA, HSC group, password in one form | **Missing integrations. Not mocked.** The sign-up form can become a guided 3-step flow (account → academics → program) using the same fields and the same `POST` (front-end only) |
| Figma workspace, wireframes, prototype                                                | No Figma tool in this environment (checked: none of the loaded tools reach Figma)                                                                                                   | Substitute: living design system in the repo (`/gallery` in the console, token docs, HTML previews). Figma file must be made by a human or via a Figma-enabled session            |
| "Tropic Fable" design advisor                                                         | The session advisor (Fable 5.2) is available for critique; there is no separate agent by that name                                                                                  | Use the advisor at plan and pre-done checkpoints                                                                                                                                  |
| Primary **green** palette                                                             | R-065 (94d281e, today) set primary = DIU blue `#034EA2`, navy `#002652`, green as accent (official site colours)                                                                    | Keep. Green `#22A139` on white is **3.37 : 1**, below 4.5 : 1 for text, so green stays decorative or uses `--accent` (green-700)                                                  |
| Department Head / Dean "approval" screens, question import, AI mixing, audit, reports | These exist (`/reviews`, `/questions`, `/exams`, `/audit`, `/analytics`, `/ask`)                                                                                                    | Restyle and restructure, do not rebuild                                                                                                                                           |
| Framer-style animation                                                                | No motion library; R-065 uses CSS, scroll timelines and View Transitions                                                                                                            | Keep CSS-only. Candidate JS budget ≤ 180 KB gzip leaves no room                                                                                                                   |
| Bengali support                                                                       | D11: English only                                                                                                                                                                   | Out of scope                                                                                                                                                                      |

## 3. Inventory: what works, what to improve (initial read)

Candidate (after R-065): branded landing + auth shell, footer, CSS motion. Still plain: `/dashboard` (single column list
of exam cards), `Precheck`, `Submitted`, `Result`, auth pages share the old card pattern. Exam screen is intentionally
calm (§15.1) and **must not get decoration**.

Console: functional but dense. Observed in `Home.tsx`: four stat tiles chosen by permission, then lists; `Shell.tsx`:
flat 13-item sidebar (no grouping), top bar with ⌘K. Likely issues to confirm with screenshots at the 8 widths in the
prompt (not yet captured): flat nav with no sections, inconsistent page header actions, wide tables on mobile,
KPI tiles that are not tied to an action, no breadcrumbs (spec §15.3 asks for them).

Not yet inspected (next step before any build): `Exam.tsx`, console `Exams.tsx`/`Questions.tsx` layouts, E2E selectors.
Existing `id`/`data-testid` values are the contract for `e2e/tests/*.spec.ts` and must survive.

## 4. Proposed design direction

Premium institutional EdTech: DIU navy/blue on white and cool neutrals, Manrope display + Inter body, restrained
radius (one scale), 1 px borders and one soft shadow, motion 150–250 ms with `prefers-reduced-motion` off-switch.
Already largely in place via R-065; the remaining work is **composition and consistency**, not a new palette.

Invariants for every slice:

- Exam screen stays calm (§15.1). No new animation there.
- Candidate JS ≤ 180 KB gzip, LCP < 2.5 s; prerendered `/` still hydrates (`landing.spec.ts`).
- CSP: `font-src 'self'`, `img-src 'self'`, no inline script. No new runtime dependency without approval.
- No `useMemo`/`useCallback`/`memo`; semantic tokens only; routing from `react-router`.
- Token edits restyle the console too; console nav keeps its `can` gating.
- No backend, schema or API-contract changes. Existing `id`/`data-testid` preserved.
- WCAG 2.2 AA; touch targets ≥ 44 px on the exam screen.

## 5. Proposed split (one task per session, AGENTS.md rule 1)

| ID    | Slice                                                                                                                                                                                                                                       |
| :---- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| R-066 | **Foundation + evidence:** audit screenshots at 360/390/430/768/1024/1280/1440/1920, `packages/ui` gaps (Stepper, Breadcrumbs, DataTable responsive wrapper, Progress, FileDrop is _not_ built: no backend), `/gallery` updated, token docs |
| R-067 | **Candidate journey:** guided 3-step sign-up, dashboard with progress/next-action, precheck, submitted, result; same endpoints                                                                                                              |
| R-068 | **Console shell + home:** grouped, collapsible role-aware nav, breadcrumbs, mobile drawer, role-specific home                                                                                                                               |
| R-069 | **Console pages:** exams, questions, review, results, users, audit, analytics aligned to the new kit                                                                                                                                        |
| R-070 | **QA + a11y pass:** axe, keyboard, reduced motion, responsive sweep, Lighthouse budget; bug list fixed and retested                                                                                                                         |

Only R-066 gets a plan file now ([`plans/R-066.md`](plans/R-066.md)); the rest are planned when reached.

## 6. Loose ends found

- R-065 is committed but has **no row in STATUS.md** and its plan still says "approved". Confirm the done-checks ran
  (`pnpm lint typecheck test`, integration, E2E `landing`), then mark it done.
- Uncommitted `apps/candidate/src/styles.css` (count-up becomes time-based): left untouched, belongs to R-065 follow-up.

## 7. Decisions needed

1. Colour: keep DIU blue primary with green accent (recommended), or switch the primary to green?
2. Figma: substitute with the in-repo design system, or will a human create the Figma file?
3. Split: approve R-066…R-070 as above?
