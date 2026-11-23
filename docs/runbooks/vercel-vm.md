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
  plus `APP_ORIGIN_CANDIDATE=https://<project>.vercel.app` and `APP_ORIGIN_CONSOLE=https://<project>.vercel.app` —
  both the **same** origin (one project, the console under `/console`), `originOf()` strips the path —
  `COOKIE_SAME_SITE=strict`, and `CORS_EXTRA_ORIGINS=<each preview origin>`: preview hosts change per commit, and in
  production an unlisted origin fails the WS check (`ws.ts` → close 4003). Leave `TRUST_PROXY` unset.
- **Client IP**: the platform edge _appends_ the real browser IP to `X-Forwarded-For`. Caddy must trust its nginx peer
  (`trusted_proxies` in `infra/caddy/Caddyfile`) or it discards that chain and substitutes its own peer address, which
  collapses every per-IP rate limit into one bucket. Verify with
  `docker compose --profile prod exec -T valkey valkey-cli -a "$VALKEY_PASSWORD" --scan --pattern 'diu:rl:*'`:
  the key must end in the caller's public IP, not `172.x`.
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

Set both variables for **Preview and Production**. `CONSOLE_BASE` is _not_ a project variable: it is inlined in the
build command so it can only apply to the console build. Server-side secrets stay on the VM, never here:
`DATABASE_URL`, `DATABASE_DIRECT_URL`, `APP_ENCRYPTION_KEY`, `JWT_SECRET`, `COOKIE_SECRET`, `SMTP_*`,
`TURNSTILE_SECRET`, `S3_*`, `VALKEY_URL`.

**Offline:** the candidate service worker has scope `/`, so an offline navigation to `/console/*` falls back to the
candidate shell. The console is online-only by design — do not add a second service worker.

### API/edge side

- `.env` per §2. Caddy, `compose.yaml`, `infra/**`, the nginx `location /v1/` path and the API itself: no change.
- `deploy/diu-admission.conf` sets `proxy_set_header Host $http_x_original_host`, but Vercel sends `X-Forwarded-Host`,
  not `X-Original-Host`, so rewrite traffic reaches the API with an empty `Host`. Nothing in `server/api` reads `Host`
  and the Caddy site block matches any host, so this is verify-only on the first preview
  (`curl -s https://<project>.vercel.app/v1/ready`, then a login). If it does break, add to the vhost
  `map $http_x_original_host $diu_host { '' $http_x_forwarded_host; default $http_x_original_host; }` plus
  `proxy_set_header Host $diu_host;`, then re-run `./deploy/install.sh`.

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

- `curl https://<project>.vercel.app/v1/health` → ok
- `curl -sI https://<project>.vercel.app/`, `/sw.js`, `/console/`, `/console/assets/<file>` → the CSP, `no-cache` and
  `immutable` headers from `vercel.json` (`/console/*` must show the console CSP, no `require-trusted-types-for`).
- `curl https://diu-admission.abacusai.cloud/v1/ready` → `{valkey:true, database:true}`
- Lighthouse → PWA installable; DevTools → Application → Service worker active, `sw.js` served `no-cache`.
- Log in on candidate + console; start an exam (WS connects to the API host).
