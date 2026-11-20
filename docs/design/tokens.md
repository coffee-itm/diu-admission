# Design tokens

The design system lives in the repo, not in Figma (no Figma tool was available; see [`../ux-audit.md`](../ux-audit.md)). Source of truth is `packages/ui/src/tokens/`:

| File                       | Role                                                                                                    |
| :------------------------- | :------------------------------------------------------------------------------------------------------ |
| `primitives.css`           | Raw palette and scales (`--p-*`). Never referenced by apps.                                             |
| `semantic.css`             | Semantic tokens, light mode (`--surface`, `--primary`, …). The only colours in use.                     |
| `modes.css`                | Dark overrides (`:root[data-theme='dark']`).                                                            |
| `themes/modern.css`        | Default style: round, airy, soft shadow.                                                                |
| `themes/institutional.css` | Squarer, denser, navy primary, no card shadow.                                                          |
| `styles.css`               | Maps tokens to Tailwind utilities (`bg-surface`, `text-muted-foreground`, `rounded-md`, `shadow-card`). |

`data-theme` (`light` / `dark`) and `data-style` (`modern` / `institutional`) are set on `<html>` before first paint by `theme-init.js`. ESLint rejects raw colours and palette classes in `apps/*`. The live reference is the console `/gallery` (R-008, extended in R-066).

## Colour

Light values are `semantic.css`, dark values `modes.css`. Utilities are `bg-*`, `text-*`, `border-*` of the token name.

| Token                                                          | Light                               | Dark                             | Use                                                                                 |
| :------------------------------------------------------------- | :---------------------------------- | :------------------------------- | :---------------------------------------------------------------------------------- |
| `background` / `surface` / `surface-raised` / `surface-sunken` | slate 50 / 0 / 0 / 100              | navy-tinted darks                | page, cards, dialogs, wells                                                         |
| `foreground` / `muted-foreground`                              | slate 900 / 600                     | slate 100 / 400                  | text                                                                                |
| `border` / `border-strong` / `muted`                           | slate 200 / 300 / 100               | slate 800 / 700 / 850            | hairlines, inputs, quiet fills                                                      |
| `primary` / `primary-hover` / `primary-foreground`             | DIU blue / navy / white             | blue 400 / blue 300 / near-black | actions, links, focus                                                               |
| `primary-soft` / `primary-soft-foreground`                     | blue 50 / navy                      | dark blue / blue 300             | soft buttons, info alerts, selected                                                 |
| `accent`                                                       | DIU green 700                       | green 400                        | green that is allowed as text                                                       |
| `success` / `warning` / `danger` (+ `-soft`)                   | green / amber / red 700, pale fills | 400 tints, deep fills            | status text and badges                                                              |
| `brand-navy` / `on-brand` / `brand-green`                      | navy / white / DIU green 600        | same (not overridden)            | landing bands. `brand-green` is **decorative only** (icons, fills), never body text |
| `ring` / `overlay`                                             | DIU blue / navy 50 %                | blue 300 / 70 %                  | focus outline, dialog scrim                                                         |

Brand colours: navy `#002652`, royal blue `#034EA2`, green `#22A139` (daffodilvarsity.edu.bd). Green on white is 3.37 : 1, so text uses `accent` (green 700).

### Contrast gate

`packages/ui/src/tokens/contrast.test.ts` parses the CSS above, resolves the cascade for every style and mode (modern, institutional x light, dark) and computes WCAG contrast for each pair the components use. It runs in `pnpm test` and fails below **4.5 : 1** for text pairs (3 : 1 for the focus ring and the decorative green on navy). Pairs: foreground and muted-foreground on every surface; primary-foreground on primary and primary-hover; primary, accent on background and surface; every `*-soft-foreground` / status colour on its soft fill and on surface; danger-foreground on danger; on-brand on brand-navy.

R-066 found that the light-mode status text failed it (success 3.2, warning 3.2, danger on danger-soft 4.4 : 1). `success`, `warning` and `danger` now use new `--p-green-700`, `--p-amber-700`, `--p-red-700` (still the same hues, darker). The unused `-600` primitives (blue, teal, green, amber, red) were deleted in R-070; `slate-600`, `diu-blue-600` and `diu-green-600` are in use.

## Type

Inter Variable for UI text, JetBrains Mono for code and codes (`font-sans`, `font-mono`). Manrope Variable is the display face and is loaded by the candidate app only (`font-display`, landing and auth headings); the console does not load it. Latin subset, self-hosted (CSP `font-src 'self'`).

Scale = Tailwind defaults, used by role:

| Role                      | Class                                                                   |
| :------------------------ | :---------------------------------------------------------------------- |
| Page title (`PageHeader`) | `text-2xl font-semibold tracking-tight`                                 |
| Card title                | `text-base font-semibold`                                               |
| Body                      | `text-sm` (console and candidate screens), `text-base` for landing copy |
| Caption, labels, hints    | `text-xs`, `text-muted-foreground`                                      |
| Numbers in tables/stats   | add `tabular-nums`                                                      |

## Spacing

Tailwind's 4 px scale. Page gutters `p-4 sm:p-6`; card padding `p-5` (`CardBody`), stat tiles `p-4`; vertical rhythm `gap-3` (related) and `gap-6` (sections). `--density` (1 modern, 0.9 institutional) is available for dense lists. Touch targets: Button `md` is 40 px, `lg` 48 px; the exam screen needs >= 44 px.

## Radius

One scale, derived from `--radius` (modern 10 px, institutional 4 px): `rounded-sm` = 0.6 x, `rounded-md` = 1 x, `rounded-lg` = 1.4 x. Inputs and buttons use `rounded-md`, cards and dialogs `rounded-lg`, badges `rounded-full`. Primitives `--p-radius-sm/md/lg` (6 / 10 / 14 px) back the modern style.

## Shadow

Two tokens only: `shadow-card` (1 px hairline lift, none in institutional) and `shadow-pop` (menus, dialogs, sheets). Everything else is a 1 px `border`.

## Motion

Durations `--p-duration-fast` 150 ms (colour, hover), `--p-duration` 200 ms (enter, fade, progress), `--p-duration-slow` 250 ms (sheets). Utilities `animate-in`, `animate-fade`, `animate-slide`, `animate-pulse-soft`. CSS only, no motion library. `prefers-reduced-motion: reduce` caps every animation and transition to 0.01 ms (global in `styles.css`), and `[data-low-bandwidth='true']` removes them. New components add `motion-reduce:transition-none` where they transition a property themselves. The exam screen gets no new motion (rebuild plan §15.1). Route view transitions are named pseudo-elements (`::view-transition-old(root)`), which outrank a `(*)` selector in specificity, so `packages/ui/src/styles.css` switches them off with `animation: none !important` under reduced motion (R-070; an E2E case in `e2e/tests/a11y.spec.ts` guards it).

## Breakpoints

Tailwind defaults: `sm` 640, `md` 768, `lg` 1024, `xl` 1280, `2xl` 1536. Audit widths (R-066): 360, 390, 430 (phones), 768 (tablet), 1024, 1280, 1440, 1920 (desktop). Rule: no horizontal page scroll at any width; wide tables scroll inside their own container or become cards under `sm` (`ResponsiveTable`).

## Components added in R-066

All in `@diu/ui`, typed, tokens only, no dependencies, tree-shakeable (the candidate bundle only pays for what it imports).

| Component         | Notes                                                                                                                                                                                           |
| :---------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Stepper`         | `steps`, `current` (0-based; `steps.length` = all done). Exactly one `aria-current="step"`. Labels of other steps collapse under `sm`.                                                          |
| `Breadcrumbs`     | `items` (`label`, `href?`), optional `renderLink` so apps can pass a react-router `Link`. The last item is `aria-current="page"` and never a link.                                              |
| `Progress`        | `value` clamped to 0-100 (`clampPercent`), `role="progressbar"`, required `label`. No transition under reduced motion.                                                                          |
| `ResponsiveTable` | Data-driven (`columns`, `rows`, `rowKey`, `caption`, `empty`). Table with sticky first column from `sm`; card list below. Cells render in both layouts, so they must not carry ids or test ids. |

Not built, because there is no backend for them: file drop / document upload, admit card, application status.

## Console shell (R-068)

`apps/console/src/app/Shell.tsx`, tokens only, no new ones. Sidebar: `bg-surface` on `border-border`, 240 px, collapsing to a 64 px icon rail (`transition-[width]` 200 ms, off under `prefers-reduced-motion`; choice kept in `localStorage` key `diu.console.nav.collapsed`). Section headings are `h2` at `text-[11px] uppercase tracking-wider text-muted-foreground` (screen-reader only when collapsed). Active item: `bg-primary-soft text-primary-soft-foreground` plus a 2 px `before:bg-primary-soft-foreground` bar (navy in light, blue 300 in dark). Header: `bg-surface/90` blur, breadcrumbs (`Breadcrumbs`, hidden on Home) in its second row, 44 px controls below `lg`. The crest is `public/brand/crest-64.png`, served same-origin under the console base (`import.meta.env.BASE_URL`), so `img-src 'self'` holds. Sidebar and header carry a `view-transition-name`, so a route change only fades the page body. Overlays opened from state (drawer, ⌘K) return focus themselves because Radix only restores it to a `Trigger`.

## Console page anatomy (R-069)

Every console page is `PageHeader` (title, description, wrapping `actions`; the title block has `min-w-0` and the `h1` breaks long words) followed by a `Card` holding a filter bar (`flex flex-wrap gap-2 border-b border-border p-3`, controls `w-full min-w-0 sm:w-auto`, no fixed pixel widths), then the content, then pagination. Content states: `Skeleton` while loading, `ErrorBox` (an `Alert` with Retry) on error, `EmptyState` with the next action when empty.

- Lists of six columns or fewer use `ResponsiveTable` (table from `sm`, cards below). Give the link that carries a test id a `cardCell` without it, and put a row test id in `rowProps`, so ids stay unique. Dense tables (analytics breakdowns, exam slots, live sessions) keep `Table`, which scrolls inside its own card.
- A CSS grid with `grid gap-*` has one `auto` column, and `auto` takes the min-content width of its widest descendant, so a wide table or `datetime-local` input pushes the whole page past the viewport. Use `grid grid-cols-1` (`minmax(0, 1fr)`) on page and tab-panel grids, and `minmax(0,1fr)` inside custom templates.
- `TabsList` scrolls sideways inside itself instead of widening the page.
