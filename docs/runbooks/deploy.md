# Native release (R-072)

## Private rehearsal

Follow [README](../../README.md#run-locally). Use a non-root account on a fresh Ubuntu 24.04 x86_64 runner
with Node 24, pnpm 11.13.1, build-essential, curl, ca-certificates, dpkg, tar, gzip, iproute2, util-linux and
standard Noble runtime libraries (including libicu74, libldap2, libedit2, libreadline8t64, libxml2 and libxslt1.1).
The filesystem needs executable files and POSIX xattrs. From the checkout root, before setup:

```bash
scripts/provision-native.sh
export PATH="/tmp/opencode/diu-native/bin:$PATH"
export DIU_NATIVE_CHECKSUMS=/tmp/opencode/diu-native/installed.sha256
CI=1 scripts/run-native.sh preflight
```

Keep both exports for subsequent steps (use job-level `DIU_NATIVE_CHECKSUMS` and `$GITHUB_PATH` in Actions).
Provision once per fresh runner. The script creates `/tmp/opencode` privately if absent, requires mode 700
and refuses to replace an existing `diu-native`. It verifies [archive SHA-256 pins](../../deploy/native/archives.lock)
before extracting PostgreSQL 17.12 (client, server, citext), pgvector 1.0.0, libpq5, libLLVM19, age, Mailpit
1.27.0, VersityGW 1.11.0 and k6 1.3.0 and compiling Valkey 8.1.13. Review any changed or retired upstream
archive before updating pins. `installed.sha256` checks for changes since this build; the default CI
[image hashes](../../deploy/native/linux-amd64.sha256) identify the original runner only. Its Valkey binaries
embed a host and timestamp, so a fresh compiler build needs the explicit manifest above.
Install Playwright Chromium with `pnpm --filter @diu/e2e exec playwright install chromium` before browser tests.

Use an empty mode-700 `DIU_NATIVE_STATE` directory outside the checkout. Setup generates private `local.env`,
installs frozen dependencies, builds, snapshots the compiled files, starts dependencies and migrates/seeds
`diu_e2e` only. Stop before rerunning setup; start reuses that snapshot. Logs, PIDs and persistent data are in
the state directory. After partial startup use `scripts/run-native.sh status` then `scripts/run-native.sh stop`.
Never delete the state to stop a service. Preserve the existing demo and volumes. Loopback ports: PostgreSQL
15432, native E2E Valkey 16379/14, integration Valkey 16380/15 (pub/sub crosses logical DBs), S3 17070,
SMTP 11025, worker metrics 19464. Integration drops `app` in `diu_test`, flushes only its own queue DB and uses
`diu-test`; E2E uses `diu-e2e`. Do not reuse a shared instance or SSH port forward. Legacy Testcontainers
remains the integration default without external settings. Production secrets must never enter a test shell.

## Staging and production

1. Ops confirms DNS, hosting and data owners and the authoritative DB, storage and encryption keys. Record
   revision, existing writers, service accounts, free disk/ports and load. Start with Ubuntu 24.04, 4 vCPU,
   8 GiB, 80 GB NVMe near Supabase; provision PostgreSQL 17 client, cloudflared, systemd, native Valkey and
   `/opt/node24/bin/node` 24 (also set `DIU_NODE` for migration). Restrict SSH to operator keys and management IPs. Deny inbound application ports.
   Allow only the cloudflared UID and authorized local probes to reach API loopback (host firewall); the tunnel
   must replace CF-Connecting-IP. No other reverse proxy. Test spoofed XFF, real IPv4/IPv6, LAB allowlists and
   per-IP throttling through staging. Reject upgrades from preview domains and missing browser origins.
2. Use separate staging/production accounts, secrets and hosts. Follow [Supabase](supabase.md): disable Data API
   exposure, verify citext/vector, app schema USAGE, grants and RLS. Use app_rw via transaction pool 6543,
   prepared statements disabled, app_owner via direct/session 5432 only for migration. Require `?sslmode=verify-full`,
   host-matching CA via `NODE_EXTRA_CA_CERTS` and `PGSSLROOTCERT` for libpq. Budget 8 connections per API/worker
   plus maintenance/CLI and headroom below the project cap. Confirm pool compatibility on staging. Validate an
   existing primary in place; never import a demo.
3. Use private Supabase Storage with a separate project for staging. Generated S3 keys bypass RLS across
   all buckets; keep them server-side. Set both S3 endpoints to the dashboard URL including `/storage/v1/s3`,
   use the project region and `S3_FORCE_PATH_STYLE=true`. CORS allowed all origins in testing, so protect
   signed URLs as temporary credentials. Verify upload caps, quotas and retention. Keep encrypted backups
   independent of this project; the current off-site uploader requires R2. Test images, CSV and
   webcam objects, access denial after expiry and checksum reconciliation. Verify SMTP sender, SPF/DKIM/DMARC,
   quotas, retries and OTP/invitation/result delivery to test recipients.
4. Install `deploy/native/` units, dedicated non-login `diu-api`, `diu-worker`, `diu-backup`, `diu-migrate` users and root-owned
   mode-600 `/etc/diu/runtime.env` from the example. Keep migration credentials out of runtime. Install Valkey
   binaries under `/opt/diu/bin` and `valkey.conf` under `/etc/diu`. Use a dedicated `diu-valkey` account and
   `root:diu-valkey` 0640 `/etc/diu/valkey-auth.conf` containing `requirepass` and a random base64url
   secret matching `VALKEY_URL` on loopback port 16381. Set `DIU_VALKEY_CLI=/opt/diu/bin/valkey-cli` for
   activation and rollback. For remotely managed ingress, use `diu-tunnel` with a root-only 0600
   `/etc/diu/tunnel.token`, metrics on loopback 20251 and API on loopback 13001.
   Limit journald size/retention, redact secrets and invitation URLs. Verify with
   `systemd-analyze verify deploy/native/*.service deploy/native/*.timer`; reload systemd and enable units after
   activation. Check journald and restart after reboot. Use a separate tunnel user and root-protected credentials.
   Give `diu-migrate` its own nonzero UID and matching private group, no supplementary groups or writable home.
   From a reviewed, root-controlled copy of the deployment scripts, install the following as root. Keep all
   parent directories root-owned without group or public write access. Never run checkout scripts as root.

   ```bash
   install -d -o root -g root -m 0755 /usr/local/lib/diu-deploy /opt/diu /opt/diu/releases
   install -o root -g root -m 0755 deploy/native/{common,release,migrate,activate,rollback}.sh /usr/local/lib/diu-deploy/
   ```

5. In a clean checkout on the target architecture, export only public `API_ORIGIN=https://api.example.edu`,
   `S3_PUBLIC_ENDPOINT` (Pages strips `/storage/v1/s3` for CSP), optional `VITE_TURNSTILE_SITE_KEY`. As an unprivileged
   builder set `DIU_STAGING_ROOT` to a private mode-700 directory outside the checkout. Run
   `deploy/native/release.sh` there from the checkout root. It probes compiled imports, generates both Pages
   `_headers`, writes `$DIU_STAGING_ROOT/<sha>.tar` and prints its SHA-256. Authenticate the full Git SHA and
   digest independently through the approved build record. Never take the expected digest from the upload.
   In a clean root operator shell on staging, with no path overrides or secrets, promote the uploaded archive:

   ```bash
   deploy=/usr/local/lib/diu-deploy
   "$deploy/release.sh" promote "$sha" "$digest" < "$archive"
   ```

   This snapshots and verifies the archive before extraction, checks the revision and dependency links and
   publishes `/opt/diu/releases/<sha>` root-owned and read-only. Never replace or edit published revisions.
   Both VITE bases are HTTPS **ending in `/v1`**; clients convert to
   `wss://api.example.edu/v1/ws` and `/v1/ws/console`. Assign separate Pages projects to `candidate/` and
   `console/` at `/` on `admission.example.edu` and `staff.example.edu`. Retain previous deployment IDs.
   Replace placeholders in `tunnel.yml`, validate `cloudflared tunnel ingress validate` with the installed config.
   Enable DNS, TLS 1.2+, compression for static assets, CDN and available managed rules. Bypass caching for API,
   cookies and private objects. No interactive challenges on REST/WS. No authenticated preview domains.

6. On authorized staging first, freeze writes, drain jobs, flush sessions, snapshot and compare data/object hashes.
   Stop old writers and scheduler. In a clean root shell export only the migration secrets `DATABASE_DIRECT_URL`
   and `NODE_EXTRA_CA_CERTS` (root-owned CA readable by the migration user). Use percent-encoded credentials,
   explicit port 5432 (runtime 6543) and exactly `?sslmode=verify-full`. Omit `REPLICA_DATABASE_URL` and
   `NODE_TLS_REJECT_UNAUTHORIZED`. Run `"$deploy/migrate.sh" "$sha"`; Node runs under `diu-migrate`.
   Discard migration credentials. Check the root-only `/opt/diu/markers/<sha>.migrated` and run
   `"$deploy/activate.sh" "$sha"`. Rehearse a retry, a rejected invalid CA and a failed readiness check
   on disposable staging revisions before public deployment. Confirm the prior release returns to readiness.
   Check readiness, one scheduler and fresh jobs. Switch Pages deployments/routes and run `deploy/native/smoke.sh`
   on the origin host with runtime variables exported. Verify login, cookies, MFA, reconnect, submission, scoring,
   release, storage, analytics and audit. Exercise API/worker/Valkey/tunnel restart and database interruption.
   Rehearse rollback and authorized staging-only §18.3 load. Record p95s, errors, resource peaks and answer parity.
7. Cut over publicly only after authorization, outside exam windows, repeating the freeze and reconciliation.
   Smoke with test accounts. On login/readiness/save/scoring/release/integrity failure freeze again, stop new
   writers, reconcile intervening writes, verify schema compatibility, run `"$deploy/rollback.sh"` and
   restore previous Pages IDs and routing. Never run divergent schedulers or silently rewind data. Keep artifacts
   and backups through successful drills.

## Pages publication for step 6

Use two Cloudflare Pages **Direct Upload** projects per environment. Bind their custom domains, confirm TLS
and record current deployment IDs first. Use an unprivileged operator account on the release host with a
trusted installation of Wrangler 4.176.0. In a separate shell without runtime or database secrets, set:

```bash
export PAGES_ENVIRONMENT=staging PAGES_BRANCH=main
export PAGES_CANDIDATE=diu-staging-candidate PAGES_CONSOLE=diu-staging-console
export API_ORIGIN=https://api.staging.example.edu S3_PUBLIC_ENDPOINT=https://objects.example.edu
release="/opt/diu/releases/${sha:?approved full revision}"
bash deploy/native/publish-pages.sh "$release"
```

Replace examples with the approved project names and exact build origins. `PAGES_BRANCH` must be the configured
production branch **of each staging project**. The first command checks local files only. Confirm the account,
branch and project mappings in Cloudflare; the script cannot verify remote settings offline. After the
[Supabase check](supabase.md#read-only-runtime-check) and VPS activation, inject `CLOUDFLARE_ACCOUNT_ID`
and a scoped Pages Edit `CLOUDFLARE_API_TOKEN` using the protected release environment. Only with authorization:

```bash
bash deploy/native/publish-pages.sh "$release" publish staging "$sha"
```

Uploads are sequential. Capture both deployment URLs and IDs. If either fails, freeze traffic, inspect both
projects and restore previous successful deployments before reopening. Check custom domains with the smoke
script from a separate runtime shell. For public cutover use a separate production account configuration,
project pair and production build; set `PAGES_ENVIRONMENT=production` and confirm `publish production` only
after all launch gates pass. Keep staging and production builds in separate release roots or hosts.

## Historical Compose deployment (R-035)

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
