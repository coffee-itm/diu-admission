# Security review (R-061) — 2026-11-18

Scope: API, worker, both SPAs, Caddy edge, database. Method: OWASP ASVS 4.0 L2 checklist against the code, the
mandatory test suites (§13.9), `pnpm audit`, and a header scan of the containerised stack.

## Findings fixed during this review

| #   | Severity | Finding                                                                                                                                  | Fix                                                                                                                                                |
| :-- | :------: | :--------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   |   High   | 24 high/critical advisories in pinned deps (Fastify validation bypasses, Nodemailer, React Router, ws, Zod, fast-xml-parser via AWS SDK) | Upgraded to patched versions; pnpm `overrides` for transitive `ws` and `fast-xml-parser`. `pnpm audit --prod`: 0 high/critical (2 moderate remain) |
| 2   |   High   | `TRUST_PROXY=true` trusted every `X-Forwarded-For` hop → clients could spoof their IP past per-IP rate limits and the LAB IP allowlist   | Trust only private/loopback proxies (Caddy); `true` refused in production; regression test added                                                   |
| 3   |  Medium  | Body validation ran before auth guards → unauthenticated callers learned request schemas                                                 | Guards moved to `onRequest` (before validation)                                                                                                    |
| 4   |  Medium  | `dom_injection` false positive on Radix focus guards would have warned/terminated honest candidates                                      | Detector allows the app's own UI-library nodes; unit test                                                                                          |
| 5   |  Medium  | One early exam message could leave the send chain rejected → later answers and the submit silently dropped                               | Chain waits for key import and never stays rejected; covered by E2E J1                                                                             |
| 6   |   Low    | PATCH bodies applied Zod defaults (could reset structural exam fields)                                                                   | `patchOf()` strips defaults                                                                                                                        |

## ASVS L2 checklist (summary)

| Area                  | Status | Evidence                                                                                                                                                           |
| :-------------------- | :----: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V2 Authentication     |   ✅   | argon2id m=64 MiB; lockout 5/15 min with generic 401; OTP hashed, 5 attempts, 10 min; TOTP mandatory for Admin/Dean/Head + recovery codes; no enumeration (tests)  |
| V3 Session management |   ✅   | 15-min JWT in memory; refresh rotation + family revoke on reuse (test); httpOnly Secure SameSite=Strict cookie per app; logout-all, device list                    |
| V4 Access control     |   ✅   | Single policy module, matrix test of every role × action; scoped SQL filters; candidate routes can't reach staff data (test)                                       |
| V5 Validation         |   ✅   | Zod on every body/query/param; strict response schema for candidate questions (fails closed)                                                                       |
| V7 Errors & logging   |   ✅   | Error envelope without stack traces; pino with PII redaction; hash-chained audit log + off-database anchors (tamper tests)                                         |
| V8 Data protection    |   ✅   | AES-256-GCM for TOTP secrets, session keys, AI key, SEB key; answer keys never selected on candidate paths (secrecy suite); withheld results never returned (test) |
| V9 Communications     |   ✅   | HSTS preload, TLS by Caddy; CSP per origin with Trusted Types on the exam origin                                                                                   |
| V12 Files             |   ✅   | Presigned uploads with type + size limits; CSV parsed with row/size caps                                                                                           |
| V13 API               |   ✅   | CORS allowlist; rate limits (Valkey); `/v1/metrics` internal only (404 via Caddy)                                                                                  |
| V14 Config            |   ✅   | Non-root images, read-only FS, no-new-privileges, only Caddy publishes ports, no default credentials (CLI admin)                                                   |

## Header scan (containerised stack, http://localhost:8080)

`Content-Security-Policy` (script-src 'self' 'wasm-unsafe-eval', require-trusted-types-for 'script'), `Strict-Transport-Security`,
`X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy: same-origin`,
`Cross-Origin-Resource-Policy: same-site` — all present.

## Open items (need your environment)

- External penetration test against staging.
- Supabase hardening script applied to the real project (`docs/runbooks/supabase.md` checklist).
- Trivy image scan runs in CI (needs the GitHub remote).
