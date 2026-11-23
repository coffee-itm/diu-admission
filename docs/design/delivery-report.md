# UI redesign: delivery report (R-065 … R-070)

Written 2026-11-19 to 2026-11-20 at the end of R-070. Every number below comes from a run recorded in this report or in a linked file;
nothing is estimated. Strategy and scope: [../ux-audit.md](../ux-audit.md). Tokens and components: [tokens.md](tokens.md).
Raw audit output: [audit/report.md](audit/report.md) (responsive), [audit/a11y.md](audit/a11y.md) (axe).

## 1. Initial problems

From the source review in [../ux-audit.md](../ux-audit.md) (§3) and the first audit run (R-066):

- Candidate side: the landing and auth pages were branded in R-065, but the dashboard, pre-check, submitted and result
  pages were plain single-column lists. Sign-up was one long form.
- Console: a flat 13-item sidebar with no grouping, no breadcrumbs, KPI tiles that were not tied to an action, wide tables
  that did not fit a phone.
- The R-066 audit (432 screen visits) measured horizontal overflow on console `/results`, `/analytics` and `/org` at
  360 to 430 px.
- No shared pieces for steps, breadcrumbs, progress or responsive tables; no contrast test (light-mode status text was
  3.2 : 1).

## 2. Design direction

DIU navy and royal blue on white and cool neutrals, green as an accent (never body text: green on white is 3.37 : 1).
Manrope for display type on the candidate side, Inter for text, one radius scale, 1 px borders and one soft shadow,
motion 150 to 250 ms, CSS only, with a `prefers-reduced-motion` off switch. The exam screen stays calm and gets no
decoration. English only (decision D11). No Figma file exists: the design system lives in the repo (`/gallery` in the
console and [tokens.md](tokens.md)).

## 3. What changed, by slice

| Slice | Delivered                                                                                                                                                                                                    |
| :---- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-065 | Brand tokens, branded landing and auth shell, CSS motion. (The prerendered, hydrated landing page is R-062.)                                                                                                 |
| R-066 | `Stepper`, `Breadcrumbs`, `Progress`, `ResponsiveTable`; contrast test in `pnpm test`; `/gallery` sections; token docs; the 8-width audit.                                                                   |
| R-067 | Guided 3-step sign-up, dashboard "Next step" card and per-exam Register / Take the test / Result strip, `Stepper` on pre-check, submitted, result.                                                           |
| R-068 | Console shell: grouped role-filtered nav, collapsible 240 / 64 px sidebar, breadcrumbs, 44 px phone controls, drawer, command palette focus return, page-only view transitions, "Needs your attention" home. |
| R-069 | Console pages on the new kit (exams, questions, reviews, results, users, audit, analytics, integrity): `ResponsiveTable` phone cards, overflow fixes, Retry on error states.                                 |
| R-070 | This QA pass (section 5 and 6).                                                                                                                                                                              |

New components: `Stepper`, `Breadcrumbs`, `Progress`, `ResponsiveTable` (all in `@diu/ui`). Interactions and motion:
CSS entrance fades, a scroll-driven header on the landing page, route view transitions (page body only), sidebar width
transition, focus return after the drawer and command palette. Every one of them is switched off under
`prefers-reduced-motion: reduce` (see the bug found in section 6).

## 4. Pages redesigned

Candidate: `/`, `/login`, `/signup`, `/verify`, `/forgot`, `/reset`, `/dashboard`, `/exam/:id/precheck`, `/submitted`,
`/result` (the exam screen itself was only checked, not restyled).
Console: shell, `/` home, and on the new kit (R-069) `/questions`, `/exams`, `/results`, `/integrity`, `/users`, `/audit`
and `/analytics`. The R-069 STATUS row says Live, Reviews and Health were not restyled; `/org` received only the 360 to
430 px overflow fix; `/settings`, `/ask` and `/gallery` are not named in any slice. All of them are covered by the audits.

## 5. Results (R-070 runs, Docker stack, 2026-11-19 to 2026-11-20)

Stack: `docker compose --profile dev up -d --build caddy`, `CANDIDATE_URL=http://localhost:8080`,
`CONSOLE_URL=http://localhost:8080/console`, `E2E_RESET_RATE_LIMITS=1`.

### Responsive audit (`pnpm --filter @diu/e2e audit:responsive`)

592 screen visits (37 screens x 8 widths x 2 themes, including the populated `/submitted` and `/result` of a finished and released exam; widths 360, 390, 430, 768, 1024, 1280, 1440, 1920):
**0 with horizontal overflow, 0 with console errors or failed requests, 0 with the theme not applied.**
The R-066 audit ran 432 visits; R-069 left 9 visits with `POST /auth/refresh 429` from the production rate limiter.
The audit now clears the `diu:rl:*` counters before every visit (the same `E2E_RESET_RATE_LIMITS` switch the specs use), so
those are gone.

### Accessibility (axe)

[audit/a11y.md](audit/a11y.md): axe-core 4.14.1 through `@axe-core/playwright` 4.14.0, tags `wcag2a`, `wcag2aa`, `wcag21a`,
`wcag21aa`, `wcag22aa`, on every candidate route and every console route an admin can reach (including detail pages,
the two signed-out console pages, the exam screen, `/submitted` and `/result` in their populated states, the open drawer and the open command palette), light and dark, at 360
and 1280 px: **152 scans, 0 serious or critical violations, 0 moderate or minor, 0 duplicate element ids.** (Not counted: 19 colour-contrast nodes on three landing-page scans, below. In axe-core 4.14.1 the `duplicate-id` rules are deprecated and off, so the audit checks duplicate ids itself.) 40 rules
evaluated, including `color-contrast` and `target-size` (WCAG 2.5.8).
Not decided by axe ("incomplete", listed in a11y.md): `color-contrast` in 94 scans (text over gradients, photos or
overlapping elements), `aria-hidden-focus` (Radix modal guards), `aria-valid-attr-value`
(exam detail tabs). These need a human; they were not counted as passes.
Three landing-page scans (`/` light 360, light 1280, dark 1280) had colour-contrast flags that disappear with
`prefers-reduced-motion: reduce`: scroll-reveal text read mid-fade, and the transparent header over the hero photo (white
text on the dark photo, legible in a screenshot; axe cannot see through to the image). They are listed separately in
a11y.md and were not measured further.
Before the fixes the first run of the same sweep (2 widths, same stack) reported 15 serious violations (8 distinct
problems) and 12 scans with duplicate ids; see section 6.

### Keyboard and reduced motion (`e2e/tests/a11y.spec.ts`, 5 tests, desktop project)

- Sign-up: tab order name > email > phone > password > Next, step 2 SSC > HSC > group > Back > Next, step 3 reaches Back and
  Create account; every stop is on screen and draws a focus outline; Enter on Next moves on and the step heading takes focus.
- Dashboard: Tab reaches the exam card's slot select, ArrowDown picks a slot, Tab then lands on that card's Register button (enabled), all with a visible outline.
- Console shell: sidebar toggle first in tab order, nav links in document order, breadcrumb links, Ctrl+K opens the palette
  with the input focused and Escape returns focus, the drawer (360 px) opens from the keyboard, traps focus for 20 Tab
  presses, closes on Escape and returns focus to the menu button, with no duplicate ids while it is open.
- With `prefers-reduced-motion: reduce`: no computed animation or transition duration above 1 ms and no running animation
  above 1 ms on sign-up (3 steps), dashboard, console home, collapsed sidebar, command palette, drawer, `/`, `/login`,
  `/forgot`, and after a link navigation (view transition). A separate case samples `document.getAnimations()` on every frame
  for 800 ms from before a console nav-link click: none above 1 ms with reduced motion, and (positive control, same page,
  preference off) at least one without it, so the sampler is not blind.

### Performance

- Candidate initial JS: **161.8 KB gzip of 180 KB** (`infra/scripts/bundle-budget.mjs`: gzip level 6, KiB; R-067: 161.7;
  R-065: 158.1). The "174 KB" Lighthouse shows for the same file is a different measure: 173,845 B transferred (decimal kB,
  response headers included) of 532,743 B raw. Measured the same day: gzip -6 165,691 B (161.8 KiB), gzip -9 165,435 B, Caddy's
  gzip 171,900 B, Caddy's zstd 172,687 B. Caddy's encoder level is lower than the script's, which is the whole gap.
- Lighthouse: **not reproducible from the repo.** No script, config or dependency for it exists (R-062 ran it by hand and
  recorded only numbers in STATUS.md). The runs below are ad hoc: Lighthouse 13.6.0 installed with `npm install` in a
  temporary directory outside the repo (no repo dependency added), Chromium from the Playwright cache, 3 runs per page, median
  shown, against the Docker stack built from this slice.
- **Profile names (corrected).** Rebuild plan §15.5 and §18.3 budget "LCP < 2.5 s on Fast 3G at 360 px". That is Lighthouse's
  mobile preset, called "Slow 4G" in Lighthouse and "Fast 3G" in WebPageTest (150 ms RTT, 1.6 Mbps down, 750 kbps up, 4x CPU).
  Earlier drafts of this report, and the R-062 prerender commit, called the devtools-applied variant "Slow 3G"; that was wrong.
  There is one budget profile and two ways to apply it:
  `lighthouse <url> --form-factor=mobile --chrome-flags="--headless=new --no-sandbox"` (**simulated**, Lighthouse's default;
  150 ms RTT, 1638.4 kbps) and the same with `--throttling-method=devtools --throttling.rttMs=0 --throttling.throughputKbps=0
--throttling.requestLatencyMs=562.5 --throttling.downloadThroughputKbps=1474.56 --throttling.uploadThroughputKbps=675
--throttling.cpuSlowdownMultiplier=4` (**devtools**, the same profile with Lighthouse's own conversion applied to the real
  connection).

Final build (3-run medians):

| Page      | Method    | Perf | A11y | Best practices | SEO |     FCP |         LCP |    TBT |   CLS |
| :-------- | :-------- | ---: | ---: | -------------: | --: | ------: | ----------: | -----: | ----: |
| `/`       | simulated |   94 |  100 |             96 | 100 |  983 ms | **2745 ms** | 167 ms | 0.024 |
| `/signup` | simulated |   97 |  100 |             96 | 100 |  972 ms |      972 ms | 192 ms | 0.003 |
| `/login`  | simulated |   98 |  100 |             96 | 100 |  954 ms |      954 ms | 160 ms | 0.018 |
| `/`       | devtools  |   93 |  100 |            n/a | n/a | 1769 ms |     1941 ms | 260 ms | 0.024 |
| `/signup` | devtools  |   92 |  100 |            n/a | n/a | 2695 ms | **2695 ms** |      0 | 0.002 |
| `/login`  | devtools  |   93 |  100 |            n/a | n/a | 2625 ms | **2625 ms** |      0 | 0.017 |

**The LCP budget is not met.** On the budget profile each of the three pages is over 2.5 s under at least one method: `/` is
2.75 s simulated, `/signup` is 2.70 s and `/login` is 2.63 s devtools-applied. Accessibility is 100 on all three (budget
95). The only console entry on any page is the signed-out silent refresh (`401 /v1/auth/refresh`, by design); no CSP
violation was logged and `landing.spec.ts` passes.

**Where `/` LCP comes from (A/B on the same stack, 3-run medians, hot-swapped static files, same Lighthouse setup).**
The LCP element on `/` is the hero photo (`img.lp-kenburns`, `fetchpriority=high`, discoverable in the HTML).

| Variant of `/`                                          |              LCP simulated | CLS simulated |               LCP devtools | CLS devtools |
| :------------------------------------------------------ | -------------------------: | ------------: | -------------------------: | -----------: |
| Before R-065 (`0dafb7d`, text LCP, R-062 prerender)     |                     965 ms |         0.011 |                    2859 ms |        0.064 |
| R-065 (`94d281e`, hero photo and Manrope added)         |                    2817 ms |         0.095 |                    1712 ms |        0.241 |
| This slice, no font preload                             |                    2885 ms |         0.096 |                    1736 ms |        0.241 |
| Preload Inter and Manrope                               |                    2818 ms |         0.001 |                    2070 ms |        0.000 |
| **Preload Manrope only (kept)**                         | 2734 ms (final build 2745) |         0.024 | 1911 ms (final build 1941) |        0.024 |
| Manrope only, module script removed (diagnostic)        |                    1654 ms |         0.024 |                    1859 ms |        0.024 |
| Manrope only, module script `fetchpriority=low` (diag.) |                    2743 ms |         0.024 |                    1942 ms |        0.024 |
| Manrope only, hero re-encoded 30 KB to 13 KB (diag.)    |                    2749 ms |         0.024 |                    1863 ms |        0.024 |

- The simulated LCP jump from 0.97 s to 2.8 s arrived with R-065 (the hero photo replaced a text LCP), not with the font
  preload. At R-065 the layout shift was already 0.095 simulated and 0.241 devtools (fonts swapping in).
- Preloading both fonts fixes CLS (0 to 0.001) but costs LCP against Manrope alone (devtools 2070 vs 1911 ms, simulated 2818 vs
  2734 ms). No preload at all leaves CLS at 0.241 devtools, over the 0.1 limit. Manrope only holds CLS at 0.024 and has the lowest
  LCP among the options that stay at or under 0.1 on both methods, so that is what `prerender.mjs` now does. A zero-network
  fallback `@font-face` with `size-adjust` / `ascent-override` was **not** tried (it needs measured font metrics and a rebuild
  per iteration); it could remove the remaining 0.024.
- Diagnostics: the page without its module script has a simulated LCP of 1654 ms (devtools 1859 ms), so about 1.1 s of the
  simulated figure is the 532 KB (173 KB transferred) hydration bundle, and about 0.7 s above the pre-R-065 baseline is the photo
  itself. Lowering the script's fetch priority and shrinking the photo from 30 KB to 13 KB changed nothing. (An earlier probe
  that seemed to show a large win from a smaller photo had a missing script and is discarded.)
- R-062 STATUS recorded simulated LCP 2.39 to 2.51 s before the prerender and 1404 ms with devtools throttling after it. My run
  of the state just before R-065 gives 965 ms simulated and 2859 ms devtools; the devtools figure is not reproducible on this
  machine (different Chromium, no earlier run kept).
- Concrete suggestion (not applied: it is a design and architecture change): make the `/` LCP independent of hydration. Give the
  landing page its own small entry that hydrates only the landing and loads the router, auth and exam code on demand
  (`/signup` and `/login` would profit too: they are empty-shell routes that wait for the whole bundle, hence 2.6 to 2.7 s
  devtools). The no-script diagnostic says this alone would bring `/` to about 1.7 s simulated. A lighter, `object-position`
  cropped hero would then be the next lever.

### Test suites

| Suite                                                    | Result                                                                                                           |
| :------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| `pnpm lint`                                              | clean                                                                                                            |
| `pnpm typecheck --force`                                 | 11 of 11 packages                                                                                                |
| `pnpm test` (unit)                                       | domain 277, schemas 7, api-client 15, email 7, api 34, ui 23, candidate 80, console 22                           |
| `pnpm test:integration`                                  | 120 passed (10 files)                                                                                            |
| `prettier --check .`                                     | clean                                                                                                            |
| E2E landing                                              | 5 of 5                                                                                                           |
| E2E J1 (desktop, tablet-768, mobile-360)                 | 8 passed, 4 skipped by project                                                                                   |
| E2E J2, J3, J4, J5 (desktop) and `pnpm test:integration` | 4 of 4 and 120 passed, from the first R-070 round; **not re-run** after the second round (no API or flow change) |
| E2E `responsive.spec.ts` + `a11y.spec.ts` (3 projects)   | 17 passed, 12 skipped by project                                                                                 |
| Responsive + axe audit                                   | 592 visits, 152 axe scans, see above                                                                             |

## 6. Bugs found in R-070 and fixed

| #   | Finding                                                                                                                                                                                                                                                                                                              | Evidence                                                       | Fix                                                                                                                                                                             |
| :-- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Reduced motion did not stop the route view transition: `::view-transition-old(root)` (a named pseudo) outranks the `(*)` selector in specificity, so `vt-in` / `vt-out` kept running.                                                                                                                                | New E2E case failed with running animations `vt-in`, `vt-out`. | `client/ui/src/styles.css`: reduced-motion block sets `animation: none !important` on `::view-transition-group/old/new(*)`.                                                     |
| 2   | Console home: the icon-only "Results" link on each exam row had no accessible name (`link-name`, 39 to 40 nodes).                                                                                                                                                                                                    | axe, light and dark, 360 and 1280                              | `aria-label="Results for <exam title>"`.                                                                                                                                        |
| 3   | Sideways-scrolling tables were not keyboard reachable (`scrollable-region-focusable`, analytics at 360).                                                                                                                                                                                                             | axe                                                            | `Table` wrapper takes `tabIndex=0`, `role="region"` and a label only while it overflows (ResizeObserver).                                                                       |
| 4   | Sign-up "Sign in" link distinguished from the sentence by colour only (`link-in-text-block`).                                                                                                                                                                                                                        | axe                                                            | underline.                                                                                                                                                                      |
| 5   | Duplicate ids: `#register-slot` repeated per exam card and `#theme-toggle` twice on `/settings` and `/gallery` (both measured by the audit's own duplicate-id check). `#start-exam` and `#view-result` sit in the same per-exam card; they were not measured as duplicates, they were removed from reading the code. | audit                                                          | the three per-card `id`s removed (`data-testid`s kept); `ThemeToggle` takes an `id` prop and its `data-testid` follows it on those two pages.                                   |
| 6   | Console `/integrity/:id` overflowed 127 px at 360 px (grid `auto` column, as in R-069).                                                                                                                                                                                                                              | responsive audit                                               | `grid-cols-1`, `minmax(0,1fr)`, `break-words`.                                                                                                                                  |
| 7   | Console `/accept-invite` without a token called `GET /v1/invitations/` and logged a 400.                                                                                                                                                                                                                             | audit failed-request list                                      | the request is skipped and the page says the link is incomplete.                                                                                                                |
| 8   | Landing page layout shift: 0.241 devtools / 0.095 simulated (R-065 build): Inter and Manrope swapped in after first paint.                                                                                                                                                                                           | Lighthouse "layout shift culprits": web font loaded            | `prerender.mjs` preloads the Manrope latin subset on `/` only. CLS 0.024 on both methods; LCP effect measured in section 5 (Inter was left out because preloading it cost LCP). |
| 9   | Duplicate `nav-*` ids when the phone drawer is open (carry-over).                                                                                                                                                                                                                                                    | duplicate-id check                                             | the drawer copy of the sidebar uses `drawer-nav-*`.                                                                                                                             |
| 10  | Console `/integrity/:id`: the event timeline (`max-h-[28rem] overflow-auto`) was a scroll region with no focusable content (`scrollable-region-focusable`, serious, light and dark at 360 px). Found only once the audit scanned a populated session.                                                                | axe, final audit sweep                                         | `tabIndex=0`, `role="region"`, `aria-label="Event timeline"`.                                                                                                                   |

Carry-overs also done: `Questions.tsx` phone card title clamp (`line-clamp-2` on an inner span), Retry on the Live and
System Health error boxes, `nav.test.ts` expectations for dean, department head and a university-scoped dean taken from
`policy.ts` (the domain has no controller or invigilator role, so none were added), five unused `-600` primitives
deleted (`slate-600`, `diu-blue-600`, `diu-green-600` are in use and stay), the audit resets rate limits per visit, and
the old "console pages fit" test is now an axe-only test (serious or critical, WCAG 2.2 A/AA tags) because its overflow
half ran under Pixel 5 emulation and the resize-based test covers overflow.

## 7. Deviations from the plan and the earlier invariants

- Three per-card `id`s on the candidate dashboard were removed and the `ThemeToggle` `data-testid` changed on two console pages,
  against the "existing `id` / `data-testid` kept" invariant (they were duplicates; no spec used them).
- `@diu/ui` changed: `Table` (focusable only while it scrolls, optional `label`), `ThemeToggle` (`id` prop), `styles.css` (reduced-motion rule).
- The Manrope preload in `prerender.mjs` brings CLS from 0.241 to 0.024 (devtools) and moves devtools LCP on `/` from 1736 to 1911 ms (simulated: 2885 to 2734 ms). Option comparison in section 5.
- Lighthouse was an ad hoc run, not the R-062 setup, which is not in the repo.
- `audit/a11y.md` and `audit/report.md` are the unedited output of the final `audit.spec.ts` run.
- The domain has no controller or invigilator role, so none were added to `nav.test.ts`. J2 to J5 have only a desktop project
  (they have no tablet or phone project). The project board card #34 was not touched.

## 8. Remaining limitations

- No application form, document upload, admit card or application status: there is no backend for them (nothing mocked).
- No Figma file; the repo is the design system.
- Bengali is out of scope (D11).
- Real screen reader runs (NVDA, VoiceOver, TalkBack) and real-device checks were not done; axe and Chromium only.
- Axe "incomplete" items (section 5) and the landing header over the hero photo need a human look.
- Table scroll regions have distinct names (`label` prop, default "Scrollable table") but no automated test asserts the names: they only exist while a table overflows, and the unit tests run without a DOM.
- `/live`, `/reviews` and `/health` were not restyled (R-069 follow-up); `/org`, `/settings`, `/ask`, `/gallery` were not part of any slice.
- axe ran at 360 and 1280 px; the other six widths were checked for overflow, errors and failed requests only.

## 9. Recommendations

1. **Fix the LCP budget on all three pages (not met, section 5).** Give the landing page its own small entry that hydrates
   only the landing and loads the router, auth and exam code on demand, so `/` no longer waits for the 532 KB application
   bundle (measured: without the script `/` is 1.65 s simulated) and `/signup` and `/login` (2.6 to 2.7 s devtools-applied, empty shell
   plus the whole bundle) wait for less. Then re-measure with the A/B method above. Try a zero-network fallback `@font-face`
   (`size-adjust`, `ascent-override`) for the remaining 0.024 CLS.
2. Decide which Lighthouse method is the release gate. The budget profile is one profile (Slow 4G, called Fast 3G in the
   plan); the simulated method and the devtools-applied method disagree by up to 1.7 s per page (0.8 s on `/`) (`/` fails simulated, `/signup` and
   `/login` fail devtools-applied). Script the chosen method (Lighthouse CI with a budget) so the number is reproducible; today it
   is a manual run outside the repo.
3. Run a manual screen reader pass on sign-up, the dashboard, the exam screen and the console drawer.
4. Keep `pnpm --filter @diu/e2e audit:responsive` (with `E2E_RESET_RATE_LIMITS=1` on the Docker stack) as the pre-release
   check; it takes about 15 minutes.
