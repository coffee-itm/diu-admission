# Production topology: Vercel (SPAs) + Supabase (DB) + codespace (API)

```
browser ──https──> Vercel  candidate (PWA)  /v1/* ─rewrite─┐
                   Vercel  console          /v1/* ─rewrite─┤
browser ──wss────────────────────────────────────────────> codespace :8080 (Caddy → api, worker, valkey)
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
   TRUST_PROXY=true
   ```
2. `docker compose --profile prod up -d` (stop the local `postgres` service; the DB is Supabase).
3. Ports panel → port **8080** → Visibility **Public**. URL: `https://$CODESPACE_NAME-8080.$GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN`.
4. Codespace settings → idle timeout max (240 min) and disable auto-delete. **A stopped codespace = API down.**
   This is a staging-grade host: move to a VM (same compose file, [deploy.md](deploy.md)) before live exams.

## 3. Vercel (two projects, same repo)

| Project   | Root directory   | Env (build time)                                                                     |
| --------- | ---------------- | ------------------------------------------------------------------------------------ |
| candidate | `apps/candidate` | `VITE_WS_BASE=https://<codespace>-8080.app.github.dev/v1`, `VITE_TURNSTILE_SITE_KEY` |
| console   | `apps/console`   | same                                                                                 |

In both `vercel.json` files replace `REPLACE-WITH-CODESPACE-8080.app.github.dev` with the codespace host.
Leave `VITE_API_BASE` unset (defaults to `/v1`, i.e. the rewrite). Framework preset: Other (config is in `vercel.json`).
CSP `connect-src` allows `*.app.github.dev`; narrow it to the exact host once stable.

## 4. Verify

- `curl https://<candidate>.vercel.app/v1/health` → ok
- Lighthouse → PWA installable; DevTools → Application → Service worker active, `sw.js` served `no-cache`.
- Log in on candidate + console; start an exam (WS connects to the codespace host).

## Continuous improvement

- Every push to `main`: Vercel builds both SPAs (preview per PR). API: `git pull && docker compose --profile prod up -d --build`.
- Next steps toward production: custom domains on one registrable domain, API on a VM, Supabase Pro + network restrictions.
