# Production topology: Vercel (SPAs) + Supabase (DB) + codespace (API)

```
browser ──https──> Vercel  candidate (PWA)  /v1/* ─rewrite─┐
                   Vercel  console          /v1/* ─rewrite─┤
browser ──wss────────────────────────────────────────────> codespace :3000 (Caddy → api, worker, valkey)
                                                           └──> Supabase Postgres (Supavisor :6543)
```

HTTP goes through Vercel rewrites, so the refresh cookie stays **first-party** (`COOKIE_SAME_SITE=strict` works,
Safari/iOS included). Vercel rewrites cannot upgrade WebSockets, so the SPAs open WS directly via `VITE_WS_BASE`.

## 1. Supabase

Follow [supabase.md](supabase.md). Put the pooler URL in `DATABASE_URL` and the direct URL in `DATABASE_DIRECT_URL`.

## 2. Codespace (API)

1. `.env`: `NODE_ENV=production`, Supabase URLs, real secrets, R2 creds, SMTP, plus
   ```
   APP_ORIGIN_CANDIDATE=https://<candidate>.vercel.app
   APP_ORIGIN_CONSOLE=https://<console>.vercel.app
   CORS_EXTRA_ORIGINS=            # optional: extra preview origins, comma separated
   COOKIE_SAME_SITE=strict        # `none` only if you drop the Vercel /v1 rewrite and call the API cross-site
   # TRUST_PROXY default is fine: Vercel rewrites append X-Forwarded-For; the public address wins
   ```
2. `docker compose --profile prod up -d` (stop the local `postgres` service; the DB is Supabase).
3. The codespace only tunnels ports that were listening when it started, so bind Caddy to one of them:
   `CADDY_SITE_BIND=0.0.0.0:3000` in `.env`, then `docker compose --profile dev up -d caddy`.
   Ports panel → **3000** → Visibility **Public**. API base: `https://$CODESPACE_NAME-3000.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN`.
   (A new code port is not tunneled until the codespace is rebuilt/restarted; `gh codespace ports visibility <port>:public` 404s for it.)
4. Codespace settings → idle timeout max (240 min) and disable auto-delete. **A stopped codespace = API down.**
   This is a staging-grade host: move to a VM (same compose file, [deploy.md](deploy.md)) before live exams.

## 3. Vercel (two projects, same repo)

| Project   | Root directory   | Env (build time)                                                                     |
| --------- | ---------------- | ------------------------------------------------------------------------------------ |
| candidate | `apps/candidate` | `VITE_WS_BASE=https://<codespace>-3000.app.github.dev/v1`, `VITE_TURNSTILE_SITE_KEY` |
| console   | `apps/console`   | same                                                                                 |

In both `vercel.json` files replace `REPLACE-WITH-CODESPACE-3000.app.github.dev` with the codespace host.
Leave `VITE_API_BASE` unset (defaults to `/v1`, i.e. the rewrite). Framework preset: Other (config is in `vercel.json`).
CSP `connect-src` allows `*.app.github.dev`; narrow it to the exact host once stable.

## 4. Verify

- `curl https://<candidate>.vercel.app/v1/health` → ok
- Lighthouse → PWA installable; DevTools → Application → Service worker active, `sw.js` served `no-cache`.
- Log in on candidate + console; start an exam (WS connects to the codespace host).

### Verified on the codespace (2026-11-22)

```
GET  /                      200  (prerendered landing)
GET  /console/              200
GET  /sw.js                 200  text/javascript
GET  /manifest.webmanifest  200  application/manifest+json
GET  /brand/icon-192.png    200  image/png
POST /v1/auth/login         200  set-cookie rt_candidate ... SameSite=Strict  (cookie reaches the browser)
OPTIONS /v1/auth/login      CORS allows the configured origin, no allow-origin header for others
WS   /v1/ws                 upgrade accepted; a bad hello returns a validated error frame
```

Two traps hit while getting there:

- **Rebuild the web image after any SPA change.** `docker compose up` reuses `diu/web:dev`; a stale image serves the
  SPA shell for `/sw.js` and `/manifest.webmanifest` (200 + `text/html`), which silently breaks PWA install.
  Always `docker compose --profile dev build caddy` after building the apps.
- **The browser Origin is the Vercel host.** `APP_ORIGIN_CANDIDATE` / `APP_ORIGIN_CONSOLE` must be the Vercel domains,
  not the codespace URL, or CORS omits the header and the WS closes with `4003 origin`.

## Continuous improvement

- Every push to `main`: Vercel builds both SPAs (preview per PR). API: `git pull && docker compose --profile prod up -d --build`.
- Next steps toward production: custom domains on one registrable domain, API on a VM, Supabase Pro + network restrictions.
