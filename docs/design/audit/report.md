# Responsive audit

Generated 2026-11-19 by `pnpm --filter @diu/e2e audit:responsive` (R-066). Widths: 360, 390, 430, 768, 1024, 1280, 1440, 1920. Themes: light, dark. Screenshots are not committed (`docs/design/audit/screenshots/`, git-ignored).

- Screens x widths x themes visited: **432**
- With horizontal overflow: **0**
- With console errors or failed requests: **9**
- Theme not applied as requested: **0**

## Horizontal overflow

None.

## Console errors and failed requests

| App       | Route     | Theme | Width | What                      |
| :-------- | :-------- | :---- | ----: | :------------------------ |
| candidate | `/verify` | dark  |   768 | POST /v1/auth/refresh 429 |
| candidate | `/verify` | dark  |  1024 | POST /v1/auth/refresh 429 |
| candidate | `/verify` | dark  |  1280 | POST /v1/auth/refresh 429 |
| candidate | `/verify` | dark  |  1440 | POST /v1/auth/refresh 429 |
| candidate | `/verify` | dark  |  1920 | POST /v1/auth/refresh 429 |
| candidate | `/forgot` | dark  |   360 | POST /v1/auth/refresh 429 |
| candidate | `/forgot` | dark  |   390 | POST /v1/auth/refresh 429 |
| candidate | `/forgot` | dark  |   430 | POST /v1/auth/refresh 429 |
| candidate | `/forgot` | dark  |   768 | POST /v1/auth/refresh 429 |

## Redirected screens
