# Responsive audit

Generated 2026-11-19 by `pnpm --filter @diu/e2e audit:responsive` (R-066). Widths: 360, 390, 430, 768, 1024, 1280, 1440, 1920. Themes: light, dark. Screenshots are not committed (`docs/design/audit/screenshots/`, git-ignored).

- Screens x widths x themes visited: **432**
- With horizontal overflow: **16**
- With console errors or failed requests: **0**
- Theme not applied as requested: **0**

## Horizontal overflow

| App     | Route        | Theme | Width | Overflow | Offending elements                                                                                                                                                                        |
| :------ | :----------- | :---- | ----: | -------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| console | `/results`   | light |   360 |     92px | `select.rounded-md.border.border-border-strong (right 452 > 360)`                                                                                                                         |
| console | `/results`   | light |   390 |     62px | `select.rounded-md.border.border-border-strong (right 452 > 390)`                                                                                                                         |
| console | `/results`   | light |   430 |     22px | `select.rounded-md.border.border-border-strong (right 452 > 430)`                                                                                                                         |
| console | `/analytics` | light |   360 |     93px | `div.rounded-lg.border.border-border (right 453 > 360)`<br>`div.flex.items-start.justify-between (right 452 > 360)`<br>`button.inline-flex.items-center.justify-center (right 432 > 360)` |
| console | `/analytics` | light |   390 |     63px | `div.rounded-lg.border.border-border (right 453 > 390)`<br>`div.flex.items-start.justify-between (right 452 > 390)`<br>`button.inline-flex.items-center.justify-center (right 432 > 390)` |
| console | `/analytics` | light |   430 |     23px | `div.rounded-lg.border.border-border (right 453 > 430)`<br>`div.flex.items-start.justify-between (right 452 > 430)`<br>`button.inline-flex.items-center.justify-center (right 432 > 430)` |
| console | `/org`       | light |   360 |     62px | `div.grid.gap-4 (right 422 > 360)`<br>`div.rounded-lg.border.border-border (right 422 > 360)`<br>`div.flex.items-start.justify-between (right 421 > 360)`                                 |
| console | `/org`       | light |   390 |     32px | `div.grid.gap-4 (right 422 > 390)`<br>`div.rounded-lg.border.border-border (right 422 > 390)`<br>`div.flex.items-start.justify-between (right 421 > 390)`                                 |
| console | `/results`   | dark  |   360 |     92px | `select.rounded-md.border.border-border-strong (right 452 > 360)`                                                                                                                         |
| console | `/results`   | dark  |   390 |     62px | `select.rounded-md.border.border-border-strong (right 452 > 390)`                                                                                                                         |
| console | `/results`   | dark  |   430 |     22px | `select.rounded-md.border.border-border-strong (right 452 > 430)`                                                                                                                         |
| console | `/analytics` | dark  |   360 |     93px | `div.rounded-lg.border.border-border (right 453 > 360)`<br>`div.flex.items-start.justify-between (right 452 > 360)`<br>`button.inline-flex.items-center.justify-center (right 432 > 360)` |
| console | `/analytics` | dark  |   390 |     63px | `div.rounded-lg.border.border-border (right 453 > 390)`<br>`div.flex.items-start.justify-between (right 452 > 390)`<br>`button.inline-flex.items-center.justify-center (right 432 > 390)` |
| console | `/analytics` | dark  |   430 |     23px | `div.rounded-lg.border.border-border (right 453 > 430)`<br>`div.flex.items-start.justify-between (right 452 > 430)`<br>`button.inline-flex.items-center.justify-center (right 432 > 430)` |
| console | `/org`       | dark  |   360 |     62px | `div.grid.gap-4 (right 422 > 360)`<br>`div.rounded-lg.border.border-border (right 422 > 360)`<br>`div.flex.items-start.justify-between (right 421 > 360)`                                 |
| console | `/org`       | dark  |   390 |     32px | `div.grid.gap-4 (right 422 > 390)`<br>`div.rounded-lg.border.border-border (right 422 > 390)`<br>`div.flex.items-start.justify-between (right 421 > 390)`                                 |

## Console errors and failed requests

None.

## Redirected screens
