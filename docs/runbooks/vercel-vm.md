# Production topology: Vercel (SPAs) + Supabase (DB) + Docker on the VM (API)

```
browser ──https──> Vercel project (one origin, both SPAs)
                   /            candidate PWA (prerendered landing)
                   /console/    console SPA
                   /v1/* ─rewrite─┐
browser ──wss────────────────────┴───────────────────────> diu-admission.abacusai.cloud  (platform edge)
                                                           └─> nginx :80 → Caddy :8080 → api:3000
                                                                                        └─> Supabase Postgres (Supavisor :6543)
```

HTTP goes through Vercel rewrites, so the refresh cookie stays **first-party** (`COOKIE_SAME_SITE=strict` works,
Safari/iOS included). Vercel rewrites cannot upgrade WebSockets, so the SPAs open WS directly via `VITE_WS_BASE`.

## 1. Supabase

Follow [supabase.md](supabase.md). Put the pooler URL in `DATABASE_URL` and the direct URL in `DATABASE_DIRECT_URL`.

## 2. API host (this VM)

`./deploy/install.sh` links the nginx vhost and brings the stack up; re-run it after a reboot or an image update.

```
platform edge (TLS) → nginx :80 → Caddy :8080 (container) → api:3000
```

- **Caddy listens on plain HTTP only.** TLS terminates before the VM, and nginx owns :80/:443 — do not map those ports
  on the `caddy` service or configure certificates.
- **`VALKEY_PORT=6380`**: port 6379 is held by the VM's own `redis-server`, so the container publishes on 6380 and
  `VALKEY_URL` must match.
- **`.env` for production**: `NODE_ENV=production`, Supabase URLs, real secrets, real `SMTP_*` (see §5), `S3_*` (see §4),
  plus the **container** origins the API actually reads — `compose.yaml:40-42` maps `APP_ORIGIN_CANDIDATE` /
  `APP_ORIGIN_CONSOLE` / `API_ORIGIN` from `CONTAINER_ORIGIN_CANDIDATE`, `CONTAINER_ORIGIN_CONSOLE`,
  `CONTAINER_API_ORIGIN`. **Setting `APP_ORIGIN_CANDIDATE` in `.env` does nothing in a container** — those lines are
  the host values for `pnpm dev`. So:
  - `CONTAINER_ORIGIN_CANDIDATE=https://<project>.vercel.app` (bare origin, no path: it is also the base for the
    result-portal link and the SEB `startURL`).
  - `CONTAINER_ORIGIN_CONSOLE=https://<project>.vercel.app/console` (the path is required — it is the base for
    `/accept-invite` links; `originOf()` strips it before the CORS/WS comparison).
  - `CONTAINER_API_ORIGIN=https://<project-api-host>` — `verifySeb()` hashes `API_ORIGIN + req.url`, so a LAB exam's SEB
    Config Key only matches when this is the public host.
  - `COOKIE_SAME_SITE=strict` (the browser only ever talks to the Vercel origin for `/v1`, so the refresh cookie is
    first-party), `CORS_EXTRA_ORIGINS=<each preview origin>` (preview hosts change per commit; in production an
    unlisted origin fails the WS check — `ws.ts` → close 4003), `TRUST_PROXY` unset. Then `./deploy/install.sh`.
  - Confirm it took: `docker compose --profile prod exec -T api printenv APP_ORIGIN_CANDIDATE APP_ORIGIN_CONSOLE API_ORIGIN`.
- **Client IP**: the platform edge _prepends_ the real browser IP to `X-Forwarded-For`; Caddy must trust its nginx peer
  (`trusted_proxies` in `infra/caddy/Caddyfile`) or it discards that chain and substitutes its own peer address.
  Verify with `docker compose --profile prod exec -T valkey valkey-cli -a "$VALKEY_PASSWORD" --scan --pattern 'diu:rl:*'`:
  the key must end in the caller's public IP, not `172.x`.
- **KNOWN DEFECT (D-29) — requests arriving through the Vercel rewrite are keyed on Vercel's IP, not the candidate's.**
  Vercel **appends its own rotating egress address** to `X-Forwarded-For`, and the API resolves the client IP from the
  **end** of that chain (`TRUST_PROXY=loopback,linklocal,uniquelocal`). Measured 2026-11-23: the edge put the real
  browser IP at the front, Vercel appended its egress at the end, so `req.ip` was Vercel's — and it rotates, so 6
  logins from one client produced 3 distinct rate-limit keys. Per-IP limits (login 10/min, register 5/h) and a LAB
  `ipAllowlist` are therefore effectively unenforced from the Vercel origin. Direct-to-edge traffic (no rewrite) is
  unaffected. Tracked as **D-29** in `docs/STATUS.md`; fix on the API side (take the client IP from the front of the
  chain, or have the nginx vhost wrap the platform's value into a header the API trusts).
- **The VM stops when idle**, and a stopped VM answers 503. Set this VM to stay on before an exam window.

## 3. Vercel (one project, both SPAs)

One project, Root Directory = repo root, Framework Preset = Other, Production Branch `main`. The whole deployment is
`vercel.json` at the repo root — a project reads only the config at its Root Directory, so the per-app
`client/*/vercel.json` files are gone.

| Route                                     | Served by                                                                                                                      |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `/`                                       | candidate PWA: prerendered landing (`client/candidate/dist/index.html`), shell `/app.html` for every other route               |
| `/console`, `/console/*`                  | console SPA (`client/console/dist` nested at `client/dist/console`, built with `CONSOLE_BASE=/console/`)                       |
| `/v1/*`                                   | rewrite → `https://diu-admission.abacusai.cloud/v1/*`: HTTP stays same-origin, so the `/v1/auth` refresh cookie is first-party |
| `wss://diu-admission.abacusai.cloud/v1/*` | opened directly (`VITE_WS_BASE`); Vercel rewrites cannot upgrade WebSockets                                                    |

`vercel.json` also owns install (`pnpm install --frozen-lockfile`, filtered to the two SPAs), build (both Vite builds,
candidate `dist` as the deployment root, console nested at `console/`), output (`client/dist`), and the CSP/cache
headers per prefix. Change the API host there if the API moves.

| Setting / env             | Value                                                             |
| ------------------------- | ----------------------------------------------------------------- |
| Root Directory            | repo root (default)                                               |
| Framework Preset          | Other                                                             |
| Node.js Version           | 24.x                                                              |
| Production Branch         | `main`                                                            |
| Build / Install / Output  | from `vercel.json` — output `client/dist`                         |
| `VITE_WS_BASE`            | `https://diu-admission.abacusai.cloud/v1`                         |
| `VITE_TURNSTILE_SITE_KEY` | Cloudflare Turnstile site key; empty = widget disabled            |
| `VITE_API_BASE`           | **leave unset** — the `?? '/v1'` default goes through the rewrite |

Set both variables for **Preview and Production**. `VITE_TURNSTILE_SITE_KEY` cannot be added with an **empty** value —
Vercel rejects it (`missing_value`) — so to leave the widget disabled, **do not create the variable at all**; an unset
`import.meta.env.VITE_TURNSTILE_SITE_KEY` is `undefined`, which is exactly the disabled state the component checks.
Preview deployments are protected by `ssoProtection` (`all_except_custom_domains`), so a preview URL 302s an
unauthenticated browser to `sso-api` — verify manually against **production**, or relax protection if previews must be
shareable. `CONSOLE_BASE` is _not_ a project variable: it is inlined in the
build command so it can only apply to the console build. Server-side secrets stay on the VM, never here:
`DATABASE_URL`, `DATABASE_DIRECT_URL`, `APP_ENCRYPTION_KEY`, `JWT_SECRET`, `COOKIE_SECRET`, `SMTP_*`,
`TURNSTILE_SECRET`, `S3_*`, `VALKEY_URL`.

**Offline:** the candidate service worker has scope `/`, so an offline navigation to `/console/*` falls back to the
candidate shell. The console is online-only by design — do not add a second service worker.

### API/edge side

- `.env` per §2. Caddy, `compose.yaml`, `infra/**`, the nginx `location /v1/` path and the API itself: no change.
- **The `X-Original-Host` trap does not fire (measured 2026-11-23).** The vhost sets
  `proxy_set_header Host $http_x_original_host`, which is what the platform edge sends. Vercel's rewrite was expected to
  send only `X-Forwarded-Host`, leaving `Host` empty — in practice a rewrite request arrives with **both**
  `X-Original-Host: diu-admission.abacusai.cloud` and `X-Forwarded-Host: <project>.vercel.app` (the platform edge
  restores the original host in front of the VM), so `Host` is correct and nothing is empty. Nothing in `server/api`
  reads `Host` anyway and the Caddy site block matches any host. Keep it as a known hazard: if a future route builds
  absolute URLs from `Host`, or the platform edge stops restoring `X-Original-Host`, add
  `map $http_x_original_host $diu_host { '' $http_x_forwarded_host; default $http_x_original_host; }` plus
  `proxy_set_header Host $diu_host;` to the vhost, then re-run `./deploy/install.sh`. (A new, distinctly named map is
  safe VM-wide; editing an existing map body silently changes every other vhost.)

## 4. Object storage

`S3_*` must point at a managed bucket in production — **R2** (what the design targets) or Supabase Storage. The
`versitygw` `s3` service is `infra,dev` only and is not started by `--profile prod`, so leaving the defaults
(`http://localhost:7070`) means question images and webcam snapshots fail. Set `S3_ENDPOINT`, `S3_REGION=auto`,
`S3_BUCKET`, the key pair, `S3_FORCE_PATH_STYLE=false`, and `S3_PUBLIC_ORIGIN` for the CSP `img-src`.

## 5. Email

`EMAIL_DRIVER=console` prints to the log and sends nothing. Production needs a real relay: set `EMAIL_DRIVER=smtp`
plus `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS`/`SMTP_SECURE` and `EMAIL_FROM`. Mailpit is `infra,dev` only.

## 6. Backups

`dump.sh` requires `BACKUP_AGE_RECIPIENT`; without it, the `backup` container fails closed. Dumps land in the `backups`
Docker volume, which lives under `/var/lib/docker` — **only `/home/ubuntu` survives an image update**, so also set
`S3_*` so dumps are pushed off-host, or move Docker's root under `/home/ubuntu`.

## 7. Verify

```bash
PROJ=https://<project>.vercel.app

# API behind the rewrite (same-origin HTTP for the browser), then the API direct.
curl -s $PROJ/v1/health; curl -s $PROJ/v1/ready; curl -s -o /dev/null -w '%{http_code}\n' $PROJ/v1/programs/public
curl -s https://diu-admission.abacusai.cloud/v1/ready        # {valkey:true, database:true}

# Headers from vercel.json. NOTE: /console/ 308-redirects to /console (trailingSlash:false) — follow it.
curl -sI $PROJ/            | grep -i content-security-policy   # candidate CSP, require-trusted-types-for present
curl -s  $PROJ/console -o /dev/null -D- | grep -i content-security-policy   # console CSP, NO require-trusted-types-for
curl -sI $PROJ/sw.js       | grep -i cache-control             # no-cache
curl -sI $PROJ/console/assets/<file> | grep -i cache-control   # public, max-age=31536000, immutable
curl -s $PROJ/ | grep -c '<h1'                                 # prerendered landing: content in the HTML, no JS

# CORS: only the Vercel origin may be echoed; a foreign origin must return no allow-origin.
curl -si -X OPTIONS $PROJ/v1/auth/login -H "Origin: $PROJ" -H 'Access-Control-Request-Method: POST' | grep -i access-control-allow-origin
curl -si -X OPTIONS $PROJ/v1/auth/login -H 'Origin: https://evil.example' -H 'Access-Control-Request-Method: POST' | grep -i access-control-allow-origin   # absent

# WebSocket origin check (the rewrite cannot upgrade WS). Needs a WS client, e.g. the repo's `ws`:
#   Vercel origin -> 101; a foreign origin -> close 4003 'origin'.
```

- Lighthouse → PWA installable; DevTools → Application → Service worker active, `sw.js` served `no-cache`.
- Log in on candidate + console; DevTools → Network → WS shows `wss://diu-admission.abacusai.cloud/v1/ws` **101** and
  the console channel `/v1/ws/console` likewise. Refresh cookie `rt_candidate`/`rt_console` is first-party on the Vercel
  host (`SameSite=Strict`, `Secure`, `Path=/v1/auth`).
- **Expect rate limits to be wrong from this origin until D-29 is fixed** — see §2. Do not read a rotating
  `diu:rl:…-<ip>` key as a misconfiguration of the VM.
