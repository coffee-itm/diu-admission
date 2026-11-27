# Screenshot index

Real UI captures of the running DIU Admission stack. Playwright chromium, 1440x900 viewport, `deviceScaleFactor: 2`, full-page PNG. Nothing here is mocked, staged, or hand-edited: every PNG is a live render of the real app against the real API.

Ordered as the shots should appear in the report: Chapter 4 (candidate journey) first, then Chapter 5 (console / staff).

Demo accounts: candidate `candidate@diu.demo`, staff `admin@diu.demo` and `dean@diu.demo`; shared password `Diu-Demo-2026!`. Exam: `DIU Admission Test — Fall 2026` (`01a2185a-a2a4-7099-b229-4a985c6262ab`), 5 sections x 10 questions, 54 minutes, REMOTE profile, `release_at` in the future.

## Chapter 4 — candidate (student) journey

| file | screen | role used | route | notes |
|---|---|---|---|---|
| candidate-landing.png | Landing / marketing home | anonymous | `/` | Public landing: hero, feature cards, Sign in / Create account. |
| candidate-landing-dark.png | Landing, dark theme | anonymous | `/` | Same route with `diu.theme=dark`. |
| candidate-login.png | Sign-in | anonymous | `/login` | Email + password form, inline validation. |
| candidate-signup.png | Sign-up | anonymous | `/signup` | Registration form (name, email, phone, password). |
| candidate-dashboard.png | Candidate dashboard | candidate | `/dashboard` | Registered exam card, status, CTA into pre-check. |
| candidate-dashboard-dark.png | Candidate dashboard, dark theme | candidate | `/dashboard` | Same route, dark theme. |
| candidate-precheck.png | Exam pre-check (device checks) | candidate | `/exam/:examId/precheck` | Camera/mic/screen checks before the declaration step. Camera background shows the headless-browser "no live camera" placeholder — expected in capture, not a defect. |
| candidate-precheck-declaration.png | Instructions + declaration | candidate | `/exam/:examId/precheck` | Rules text and the required declaration checkbox before "Begin exam". |
| candidate-exam.png | Exam screen (first question) | candidate | `/exam/:examId` | Question card, countdown timer, question grid, navigation. |
| candidate-exam-answered.png | Exam screen, answered + flagged | candidate | `/exam/:examId` | An option selected and a question flagged; grid reflects state. |
| candidate-exam-warning.png | Proctor warning modal | candidate | `/exam/:examId` | Real warning delivered by the staff "warn" API (`POST /v1/live/sessions/:id/warn`); the candidate UI surfaces it as a blocking modal. |
| candidate-exam-submit-dialog.png | Submit confirmation dialog | candidate | `/exam/:examId` | "Submit exam?" confirm step. |
| candidate-submitted.png | Exact-submitted page | candidate | `/submitted` | Post-submit confirmation shown to the candidate. |
| candidate-result.png | Result page (withheld) | candidate | `/result` | Real withheld state: `RESULT_WITHHELD`, no score shown, release time surfaced. Identical by design to `candidate-result-withheld.png` (single registration). |
| candidate-result-withheld.png | Result page (withheld, deep link) | candidate | `/result?exam=<id>` | Same withheld card reached via the exam deep link; byte-identical to `candidate-result.png` because both resolve the same registration. |
| candidate-dashboard-submitted.png | Candidate dashboard after submit | candidate | `/dashboard` | Exam card now shows the submitted / awaiting-release state. |

## Chapter 5 — console (staff) journey

| file | screen | role used | route | notes |
|---|---|---|---|---|
| console-login.png | Staff sign-in | anonymous | `/login` | Staff login (email + password). |
| console-home.png | Home / role dashboard | admin | `/` | Role-aware landing with workload/overview widgets. |
| console-home-dark.png | Home, dark theme | admin | `/` | Same route, `diu.theme=dark` (toggled in-app, auth preserved). |
| console-questions.png | Question bank list | admin | `/questions` | Filterable list of questions. |
| console-questions-dark.png | Question list, dark theme | admin | `/questions` | Same route, dark theme. |
| console-question-editor.png | Question editor (new) | admin | `/questions/new` | Section / difficulty / department selects, stem, options A-D, live candidate preview. |
| console-question-editor-dark.png | Question editor, dark theme | admin | `/questions/new` | Same editor, dark theme. |
| console-review-queue.png | Review queue | admin | `/reviews` | Department-stage review queue; shows the real "Nothing to review / You're all caught up" empty state. |
| console-review-queue-dark.png | Review queue, dark theme | admin | `/reviews` | Same route, dark theme. |
| console-exams.png | Exams list | admin | `/exams` | All exams with status. |
| console-exam-detail.png | Exam detail | admin | `/exams/:id` | Single exam overview with its slots and stats. |
| console-exam-builder.png | Exam builder — Basics (step 1) | admin | `/exams/:id/edit` | Stepper Steps: Basics / Sections / Thresholds / Security / Release. Locked-exam banner once candidates have started. |
| console-exam-builder-sections.png | Exam builder — Sections (step 2) | admin | `/exams/:id/edit` | Per-section counts and difficulty mix (easy/medium/hard) with validation ticks. |
| console-exam-builder-thresholds.png | Exam builder — Thresholds (step 3) | admin | `/exams/:id/edit` | Pass/threshold configuration. |
| console-exam-builder-security.png | Exam builder — Security profile (step 4) | admin | `/exams/:id/edit` | Security profile (REMOTE) and integrity toggles. |
| console-exam-builder-release.png | Exam builder — Release (step 5) = "release center" | admin | `/exams/:id/edit` | Result release time (Dhaka). This is the release-center screen; there is no separate release route (see Notes). |
| console-live-console.png | Live exam console | admin | `/live` | Active sessions with the green "Live · refreshes every 5 s" header and per-candidate status. |
| console-live-console-dark.png | Live console, dark theme | admin | `/live` | Same route, dark theme. |
| console-live-after.png | Live console after submission | admin | `/live` | Post-submit view of the same exam's sessions. |
| console-integrity.png | Integrity review (list) | admin | `/integrity` | Flagged sessions with risk/status filters. |
| console-integrity-dark.png | Integrity list, dark theme | admin | `/integrity` | Same route, dark theme. |
| console-integrity-detail.png | Integrity case detail | admin | `/integrity/:id` | Time-per-question chart, AI explanation ("Explain"), session panel (SEB verified, Fast answers 1, Vm suspected 1), 7-event hash-chain-verified timeline incl. the staff warning, and the decision panel. |
| console-results.png | Results | admin | `/results` | Result rows (withheld until release). |
| console-results-dark.png | Results, dark theme | admin | `/results` | Same route, dark theme. |
| console-analytics.png | Analytics | admin | `/analytics` | Cohort / item analytics charts. |
| console-ask-data.png | Ask the data | admin | `/ask` | Natural-language query surface over the data. |
| console-users.png | Users & invites | admin | `/users` | Staff accounts, roles, pending invites. |
| console-org-units.png | Org units | admin | `/org` | Faculties / departments tree. |
| console-settings.png | Settings | admin | `/settings` | Institution settings. |
| console-audit-log.png | Audit log | admin | `/audit` | Append-only audit trail of staff writes. |
| console-health.png | System health | admin | `/health` | Service / dependency health. |
| console-gallery.png | Gallery | admin | `/gallery` | Component / status gallery page (extra, not part of the required set). |

## Notes for the report author

- **Withheld result is real and expected.** The exam `release_at` is in the future, so the candidate result route returns `403 RESULT_WITHHELD` and the UI shows the withheld card with the release time (Sat 28 Nov 2026). No released-score screenshot exists because releasing is a real staff action that changes state; the withheld state is what the real UI legitimately shows and must not be faked.
- **Release center.** There is no separate `/release` route in the console. Result release is ExamBuilder **step 5 (Release)** at `/exams/:id/edit` — see `console-exam-builder-release.png`.
- **Integrity flags.** `console-integrity-detail.png` legitimately shows `Vm suspected` and `Fast answers` flags raised by the headless-capture environment (SwiftShader / automated input), plus a real staff warning in the event timeline. These are genuine detector outputs, not injected data.
- **Dark theme** was applied by clicking the in-app theme toggle (`#theme-toggle`), not by reloading, so the authenticated session is preserved in every `-dark` shot.
- **Not captured:** the candidate `/verify`, `/forgot`, `/reset` screens (no mail delivery in this environment and out of the required set). Every screen in the brief's candidate and console coverage lists is present.
- **Console `-dark` set covers:** home, questions list, question editor, review queue, live console, integrity list, results.
