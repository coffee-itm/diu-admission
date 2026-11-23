# Deploy (R-035)

```bash
# build + push images (CI does this on main) then on the host:
cp .env.example .env && chmod 600 .env    # secrets + the "Containers / production" section (CONTAINER_*, hosts, IMAGE_*)
docker compose --profile prod up -d --scale api=3 --scale worker=2   # + --profile monitoring
docker compose --profile prod run --rm api node dist/cli.js create-admin --email you@diu.edu.bd
```

- `migrate` runs once before `api` starts (primary + `REPLICA_DATABASE_URL` when set).
- Only Caddy's loopback port is published; everything else binds to 127.0.0.1. `/v1/metrics` is never routed publicly. On the Abacus VM the public path is nginx :80 → Caddy :8080 (`deploy/diu-admission.conf`, `./deploy/install.sh`); see [vercel-vm.md](vercel-vm.md).
- Production CSP comes from `vercel.json` (candidate: Trusted Types, `script-src 'self'`; `/console/*` gets its own). The CSP blocks in `infra/caddy/Caddyfile` apply only to the dev/E2E single-address site.
- Rollback: `IMAGE_TAG=<previous sha> docker compose --profile prod up -d` (migrations are additive; never drop columns in the same release that stops using them).

## Monitoring (R-050)

```bash
docker compose --profile monitoring up -d
```

- **Before the first start in production**, edit `infra/monitoring/alertmanager.yml`: replace the Mailpit `smarthost`
  with the real SMTP relay (`smtp.example:587`, `auth_username`, `auth_password`, `require_tls: true`) and set `to:`
  to the ops address. Alertmanager can't read env vars, so template the file in your deploy step and keep the result
  out of git.
- Set `CONTAINER_REPLICA_URL` (worker) when the replica runs, so `replicaHealth` and the replica alerts are active.
- Grafana is on 127.0.0.1:3001. Reach it through an SSH tunnel, or put it behind Caddy with auth.
