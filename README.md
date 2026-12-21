# DIU Admission

The centralized admission aptitude exam for Daffodil International University: question bank with a three-stage
approval workflow, a server-authoritative exam engine with anti-cheat, a live console, and scheduled mass result release.

Plan: [`docs/rebuild_plan.md`](docs/rebuild_plan.md) · Status: [`docs/STATUS.md`](docs/STATUS.md) · Changes:
[`CHANGELOG.md`](CHANGELOG.md) · Board: [GitHub Project](https://github.com/coffee-itm/diu-admission/projects)

## Layout

| Path                | What                                                                                             |
| :------------------ | :----------------------------------------------------------------------------------------------- |
| `client/candidate`  | Candidate SPA (React 19 + Vite + RR7 + Tailwind v4) — sign-up, dashboard, exam, result           |
| `client/console`    | Staff SPA — questions, reviews, exams, live console, integrity, results, analytics, users, audit |
| `server/api`        | Fastify 5 API (REST `/v1` + WebSocket `/v1/ws`), CLI (`create-admin`, `migrate`, `audit-verify`) |
| `server/worker`     | BullMQ worker — autosave flush, expiry/offline sweeps, scheduled release, email                  |
| `shared/domain`     | Pure rules: scoring, paper builder, ranking, violation policy, reconnect, RBAC policy            |
| `shared/schemas`    | Zod contracts shared by API and apps                                                             |
| `server/db`         | Drizzle schema, migrations, Supabase hardening SQL, seed                                         |
| `client/ui`         | Design tokens (modern/institutional × light/dark) + components                                   |
| `client/api-client` | Typed fetch client (silent refresh, clock sync)                                                  |
| `server/email`      | React Email templates                                                                            |
| `infra/`            | Dockerfiles, Compose (infra/dev/prod), Caddy, backup scripts                                     |
| `e2e/` · `load/`    | Playwright journeys J1–J4 · k6 smoke                                                             |

## Run locally

Use a private Linux host, Node 24, pnpm 11.13.1 and the [native prerequisites and release runbook](docs/runbooks/deploy.md).
The following starts isolated loopback services and production-built portals without reading the root `.env`.

```bash
# On a fresh Ubuntu 24.04 x86-64 host only, first run scripts/provision-native.sh.
export PATH="/tmp/opencode/diu-native/bin:$PATH"
export DIU_NATIVE_STATE=/tmp/opencode/diu-native/state
if [[ -f /tmp/opencode/diu-native/installed.sha256 ]]; then
  export DIU_NATIVE_CHECKSUMS=/tmp/opencode/diu-native/installed.sha256
fi
scripts/run-native.sh preflight
scripts/setup-native.sh
scripts/run-native.sh start
scripts/run-native.sh status
set -a
source "$DIU_NATIVE_STATE/local.env"
set +a
deploy/native/smoke.sh
pnpm test:integration
pnpm test:e2e
# When finished: scripts/run-native.sh stop
```

Candidate http://127.0.0.1:15173 · Staff http://127.0.0.1:15174 · API http://127.0.0.1:13000/v1/ready ·
Mailpit http://127.0.0.1:18025. To create a local administrator after exporting the environment, run
`node "$DIU_NATIVE_STATE/build/api/cli.js" create-admin` and follow the prompts. Keep this shell private.

### Legacy Compose development

**Prerequisites:** Node.js ≥ 24, Docker with Compose v2 (daemon running), Git. pnpm is activated automatically via
corepack at the version pinned in `package.json`.

```bash
./scripts/setup.sh --e2e                 # checks tools → creates .env (fresh secrets) → pnpm install → Playwright browser
                                         # → infra containers → migrate + seed → typecheck. Safe to re-run.
pnpm --filter @diu/api cli create-admin  # no default credentials anywhere
pnpm dev                                 # api :3000 · worker · candidate :5173 · console :5174 · Mailpit :8025
```

<details><summary>Manual steps (what the script does)</summary>

```bash
node scripts/env.mjs init                # .env from .env.example + generated APP_ENCRYPTION_KEY/JWT_SECRET/COOKIE_SECRET + dev S3
                                         # then set DATABASE_URL / DATABASE_DIRECT_URL to Supabase (docs/runbooks/supabase.md)
node scripts/env.mjs check               # (or `fix`) verifies .env; valkey/S3 host URLs must match the compose services
pnpm install --frozen-lockfile
docker compose --profile infra up -d --wait   # Valkey + Mailpit + S3 (versitygw) — the database is Supabase
pnpm db:migrate && pnpm db:seed          # org units, sections, dev question bank (against Supabase)
pnpm --filter @diu/e2e exec playwright install chromium   # E2E only (fresh Linux: also `… playwright install-deps`)
```

</details>

**Moving to another machine:** `./scripts/clean.sh` removes `node_modules`, build output, caches and test reports
(add `--docker` to also drop this project's containers and volumes). Copy the folder, or clone it once it's in git,
then run `./scripts/setup.sh` there. `.env` is gitignored: copy it along to keep your secrets (existing local sessions
and encrypted settings stay valid), or let the script generate a fresh one. `pnpm env:check` verifies it.

Sign in to the console with the admin account; you'll be asked to enrol TOTP 2FA. Invite Deans/Heads/Faculty Members
from **Users**. Candidates sign up at http://localhost:5173 (OTP codes arrive in Mailpit).

### One compose file, profiles for everything

`compose.yaml` at the repo root is the only Compose file. Combine profiles as needed:

| Profile      | Starts                                                                                                   |
| :----------- | :------------------------------------------------------------------------------------------------------- |
| `infra`      | Valkey, Mailpit, S3 (versitygw), for `pnpm dev` on the host (the database is Supabase, not a container)  |
| `dev`        | the above + migrate → api, worker, Caddy (production builds) → http://localhost:8080 and `/console`      |
| `monitoring` | Prometheus :9090, Alertmanager, Grafana :3001, Loki + Alloy, node-exporter, Uptime Kuma :3002            |
| `backup`     | encrypted `pg_dump` cron (§9 layer 3; needs `BACKUP_AGE_RECIPIENT`)                                      |
| `prod`       | valkey, migrate, api, worker, Caddy (TLS), backup. External Supabase/R2/SMTP via `CONTAINER_*` in `.env` |

```bash
docker compose --profile dev up -d --build                    # whole app in containers
docker compose --profile dev --profile monitoring up -d       # + monitoring
docker compose --profile '*' down                             # stop everything (volumes kept)
```

## Tests

```bash
pnpm test                       # unit (domain 100 % lines, schemas, api-client, detectors, email)
pnpm test:integration           # Testcontainers if no TEST_* targets; otherwise disposable native stack
pnpm test:e2e                   # Playwright J1–J5, local disposable targets above
pnpm lint && pnpm typecheck
```

## Production

See [`docs/runbooks/deploy.md`](docs/runbooks/deploy.md), [`docs/runbooks/supabase.md`](docs/runbooks/supabase.md),
[`docs/runbooks/backup-restore.md`](docs/runbooks/backup-restore.md) and [`docs/runbooks/exam-day.md`](docs/runbooks/exam-day.md).
