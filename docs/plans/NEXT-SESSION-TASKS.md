# Next tasks — one per session

Ordered work to move DIU Admission from "demos" to "safe to run a real exam". Do **one task per session**: each is
self-contained, names the files it touches, and ends with a verification you can run.

Written 2026-11-23 after R-071 (Vercel deploy) and R-072 (fresh database + demo accounts). Read
[`../runbooks/vercel-vm.md`](../runbooks/vercel-vm.md) first — it is the current production topology.

**Rule for every task:** do not start the next one until the current one's "Done when" is met. If a task blocks on
something only you can provide, it is marked **HUMAN** — skip it and come back.

---

## Task 1 — Commit the uncommitted work — ✅ DONE 2026-11-23

**Result:** commit [`96765e3`](https://github.com/coffee-itm/diu-admission/commit/96765e3) on `main`, pushed to
`origin/main`; local and remote heads match. 5 files, +572/−27. `pnpm lint` and `npx prettier --check .` were both
green before the commit. `git status` is clean apart from local-only `paseo.json`.

**Gotcha for the next session:** the commit message above fails `commitlint` — `subject-case` rejects sentence-case, so
the subject had to be lowercased (`vercel client deployment, ...`). `.env` is ignored at `.gitignore:6`
(`git check-ignore -v .env`); it was never staged.

<details>
<summary>Original task text</summary>

**Why:** R-071 and R-072 exist only in this working tree. `main` on GitHub does not contain them, so the live Vercel
deployment is _ahead of its own repository_ — a redeploy, a rollback, or a second machine would restore code that does
not match production. This is the only thing here that degrades silently with time.

**Files:** `.gitignore`, `docs/STATUS.md`, `docs/runbooks/vercel-vm.md`, `docs/plans/R-071.md`,
`scripts/demo-accounts.mjs`, plus the restructure already committed in `042553b`.

**Do:**

```bash
cd /home/ubuntu/diu-admission
git status                       # expect: 3 modified, 3 untracked (paseo.json is local-only — do not commit it)
git diff -- .gitignore           # sanity: only "+ .vercel"
pnpm lint && npx prettier --check .   # both were green on 2026-11-23
git add .gitignore docs/STATUS.md docs/runbooks/vercel-vm.md docs/plans/R-071.md scripts/demo-accounts.mjs
git commit -m "feat(deploy): Vercel client deployment, fresh database and demo accounts [R-071] [R-072]"
git push origin main
```

**Done when:** `git log --oneline -1` shows the commit, `git status` is clean apart from `paseo.json`, and
`git log origin/main --oneline -1` matches local.

**Watch for:** the commit-msg hook runs commitlint (`husky`). The message above passes conventional-commit rules. Do not
commit `.env` — it is gitignored; confirm with `git check-ignore -v .env`.

</details>

---

## Task 2 — Turn backups back on — ✅ DONE 2026-11-23

**Result:** `BACKUP_AGE_RECIPIENT` is set in `.env:48` to the generated age public key
`age1c6nkuphu3vnlzvyh3h9clvm4zhftgdyll0xrwhnzmt6redaxmvjs5mm5tf`. The private key was emailed to
`arifitmusa@gmail.com` (Gmail message id `1a207849f406e380`) and shredded from this VM — **move it into your password
manager and delete that email**. The backup container was recreated and forced a dump:
`/backups/diu-20261123T082807Z.dump.zst.age` (17.7 KB) + `.sha256`, checksum OK. `verify.sh` passed against a
throwaway pgvector database (6/6 users restored, all seven row counts match, no audit rows yet on this fresh DB);
`diu:backup:last` = `2026-11-23T08:28:29Z`. The scratch DB and the transient key used for the drill were removed.

**Gotchas for the next session:**

- `.env` has `VALKEY_PASSWORD=` empty, so containers use compose's `valkey-dev-password` default — querying Valkey with
  the task's `$VALKEY_PASSWORD` sends an empty password and gets `WRONGPASS`.
- A bare scratch Postgres needs the `extensions` schema (with `citext` and `vector` installed there) and role `app_rw`
  before `pg_restore` can rebuild a Supabase-shaped dump. `verify.sh` itself was not changed.
- The forced dump also reported "uploaded to R2" via the still-running dev-only `http://s3:7070` versitygw container;
  Task 3 replaces that with real R2. Nightly cron at 02:15 is active again, but off-host durability is still Task 3.
- `age` was installed with `sudo apt install age` (not on the base image); an image update removes the binary, but only
  the public key is needed on this host for dumps.
- The image's weekly `verify.sh` cron (Sun 04:30) is scheduled but **will fail** in this container: neither
  `AGE_IDENTITY` nor `VERIFY_DATABASE_URL` is set, and the private key is deliberately off-VM. Run the drill manually as
  above; do not treat that cron as a green signal.

<details>
<summary>Original task text</summary>

**Why:** the `backups` Docker volume is **empty** and `BACKUP_AGE_RECIPIENT` is unset, so `dump.sh` exits via
`:?` and the nightly cron at 02:15 has been doing nothing. After task R-072 wiped and re-seeded the database, the only
copy is the manual dump at `/home/ubuntu/diu-backups/app-pre-reset-*.sql` — no schedule, and not recreated if that
directory is cleaned. Today a bad migration or a dropped table is unrecoverable.

**Files:** `.env` (host-local, gitignored) · `infra/backup/dump.sh` (read only) · `compose.yaml` (read only).

**Do:**

1. Generate an age keypair. **Keep the private key off this VM** — `dump.sh` deliberately encrypts to a public key so a
   compromised host cannot read its own backups.
   ```bash
   age-keygen -o /tmp/diu-backup-key.txt      # prints the public key (age1...) on stderr
   ```
   Copy `/tmp/diu-backup-key.txt` somewhere safe, then delete it from the VM and clear `/tmp`.
2. Put the **public** key in `.env`:
   ```
   BACKUP_AGE_RECIPIENT=age1...            # line 48
   ```
3. Recreate the container and force one dump immediately rather than waiting for 02:15:
   ```bash
   docker compose --profile prod up -d backup
   docker compose --profile prod exec -T backup /usr/local/bin/dump.sh
   docker compose --profile prod exec -T backup sh -c 'ls -lh /backups'
   ```
4. Restore-drill it (the script exists and is the point of the exercise):
   ```bash
   docker compose --profile prod exec -T backup /usr/local/bin/verify.sh
   ```

**Done when:** `/backups` holds a `diu-*.dump.zst.age` plus its `.sha256`, and `verify.sh` restores it and reports
matching row counts. `diu:backup:last` should appear in Valkey:
`docker compose --profile prod exec -T valkey valkey-cli -a "$VALKEY_PASSWORD" --no-auth-warning get diu:backup:last`.

**Still open after this:** the dump lands in a Docker volume under `/var/lib/docker`, which an **image update wipes**.
Off-host copy is Task 3.

**HUMAN:** nothing — you can do all of this. But the private key must not stay on the VM.

</details>

---

## Task 3 — Off-host backup storage (Cloudflare R2)

**Why:** Task 2 only makes backups exist; they are still on one disk, in a volume that an image update destroys.
`S3_*` currently points at `http://localhost:7070` — the **dev-only** `versitygw` container, which `--profile prod`
does not start. That same config also breaks question images and webcam snapshots. One fix, three problems.

**Files:** `.env` (`S3_*`, `CONTAINER_S3_*`) · `docs/runbooks/vercel-vm.md` §4.

**Do:**

1. **HUMAN:** create a Cloudflare R2 bucket and an API token with object read/write. You need: endpoint
   (`https://<account>.r2.cloudflarestorage.com`), bucket name, access key id, secret.
2. Set in `.env`:
   ```
   S3_ENDPOINT=https://<account>.r2.cloudflarestorage.com
   S3_REGION=auto
   S3_BUCKET=<bucket>
   S3_ACCESS_KEY_ID=...
   S3_SECRET_ACCESS_KEY=...
   S3_FORCE_PATH_STYLE=false
   S3_PUBLIC_ORIGIN=https://<public-host>       # only if question images must load from the browser
   CONTAINER_S3_ENDPOINT=$S3_ENDPOINT
   CONTAINER_S3_REGION=auto
   CONTAINER_S3_PUBLIC_ENDPOINT=$S3_PUBLIC_ORIGIN
   ```
   Note `S3_FORCE_PATH_STYLE=false` — `versitygw` needs `true`, R2 needs `false`.
3. `./deploy/install.sh` (recreates api/worker with the new storage config).
4. Force a dump and confirm the upload line appears:
   ```bash
   docker compose --profile prod exec -T backup /usr/local/bin/dump.sh
   ```
   R2 upload only happens when both `S3_ENDPOINT` and `S3_BUCKET` are non-empty.

**Done when:** `diu-*.dump.zst.age` is visible in the R2 bucket, and a question image renders in the console.

**Note:** the CSP in `client/*`/`vercel.json` allows `https://*.r2.cloudflarestorage.com`; if you use a custom public
host instead, add it to `img-src` in `vercel.json` **and** `infra/caddy/Caddyfile`.

---

## Task 4 — Real SMTP

**Why:** `EMAIL_DRIVER=console` selects nodemailer's `jsonTransport`, which **sends nothing** — it logs
`email (console driver)` in the worker. Your demo accounts work because they were inserted directly, but a real
candidate cannot self-register: the verification OTP is never delivered. With a fresh database this is now the
largest gap between "demo" and "someone else can use it".

**Files:** `.env` (`EMAIL_DRIVER`, `SMTP_*`, `CONTAINER_SMTP_*`) · `docs/runbooks/vercel-vm.md` §5.

**Do:**

1. **HUMAN:** get relay credentials. DIU's own mail server, or a provider (Resend/Postmark/SES — SES works over SMTP,
   which is why `EMAIL_DRIVER=ses` was removed).
2. Set in `.env` (`SMTP_PORT=587` with `SMTP_SECURE=false` is the usual STARTTLS pair; `465` pairs with `true`):
   ```
   EMAIL_DRIVER=smtp
   SMTP_HOST=...
   SMTP_PORT=587
   SMTP_SECURE=false
   SMTP_USER=...
   SMTP_PASS=...
   EMAIL_FROM="DIU Admission <no-reply@diu.edu.bd>"
   CONTAINER_SMTP_HOST=$SMTP_HOST
   CONTAINER_SMTP_PORT=$SMTP_PORT
   ```
   The `CONTAINER_*` pair is what the containers read (`compose.yaml:36-37` (lines 74-75 of `.env`)) — `SMTP_*` alone is for `pnpm dev`.
3. `./deploy/install.sh`, then check the health endpoint that already exists for this:
   ```bash
   curl -s -H 'Host: diu-admission.vm.internal' http://127.0.0.1/v1/system/health
   ```
   (console → System health runs the same `smtpWorks()` probe.)
4. End-to-end: register a candidate at https://diu-admission.vercel.app, confirm the code arrives, verify, log in.

**Done when:** a real inbox receives the verification email and the full register → verify → login journey works from
the public URL with no log-reading.

**Watch for:** rate limits (`EMAIL_RATE_PER_MIN=60`) and soft bounces will now surface as real worker retries
(`attempts ×5`) — check `docker compose --profile prod logs worker | grep email`.

---

## Task 5 — Fix D-29 (client IP through the Vercel rewrite) — ✅ DONE 2026-11-23

**Result:** Fixed in `deploy/diu-admission.conf`. Added an Nginx map matching on `$http_x_vercel_id`: when present (request routed through Vercel's rewrite), the trailing Vercel rotating egress hop is stripped from `$http_x_forwarded_for` via regex `~^(?<chain>.+),\s*[^,]+$` before forwarding to Caddy and the API. Direct requests leave `$http_x_forwarded_for` untouched. Verified: repeated candidate logins via `https://diu-admission.vercel.app/v1/auth/login` produce a single Valkey rate-limit key ending in the real client IP (`diu:rl:POST/v1/auth/login-208.122.8.14`), identical to direct edge requests.

<details>
<summary>Original task text</summary>

**Why:** the API resolves the client IP from the **end** of `X-Forwarded-For`, and Vercel's rewrite appends its own
**rotating** egress address. Measured: six logins from one browser produced three different rate-limit keys. So brute
force protection (login 10/min, register 5/h) is effectively off from the Vercel origin, and a `LAB` exam's
`ipAllowlist` would reject every legitimate candidate. Filed as issue #37 / D-29.

**Files:** `server/api/src/app.ts` (`trustProxy`, `keyGenerator`) · `server/api/src/config.ts` (`TRUST_PROXY`) ·
optionally `deploy/diu-admission.conf` · issue #37.

**Do:** pick one approach — **fix in the API** (preferred: take the client IP from the _front_ of the chain, since the
platform edge is the only ingress and always prepends the real browser IP, or derive it from a header the vhost
controls) or **fix in the vhost** (nginx wraps the platform's value into a header the API trusts). Then:

```bash
# repro before and after: two logins through the Vercel origin must hit the SAME key
curl -s -o /dev/null -X POST https://diu-admission.vercel.app/v1/auth/login \
  -H 'Content-Type: application/json' -H 'x-client: candidate' \
  -d '{"email":"x@example.invalid","password":"wrong-password-123"}'
docker compose --profile prod exec -T valkey valkey-cli -a "$VALKEY_PASSWORD" --no-auth-warning \
  --scan --pattern 'diu:rl:POST/v1/auth/login*'
```

**Done when:** repeated logins through the Vercel URL produce **one** key ending in _your_ public IP, and the same is
true for a direct-to-edge request (no regression). `TRUST_PROXY=true` is never set — `config.ts` throws in production.

**Note:** this touches `server/api` — run the full DoD (`pnpm lint typecheck test && pnpm test:integration`), and add a
regression test. It is the one task here that is not config-only.

</details>

---

## Task 6 — Your first real exam dry run

**Why:** everything so far is deployment. The product has never been driven end to end by a human on production
data — 220 seeded questions and 68 test exams were all deleted in R-072, so the bank is now empty.

**Files:** none (console + candidate UI).

**Do:**

1. Log in as `admin@diu.demo` (console, 2FA secret in `/home/ubuntu/diu-demo-credentials.txt`).
2. Create questions as `faculty@diu.demo`, review as `head@diu.demo`, approve as `dean@diu.demo` — exercise the real
   workflow rather than seeding them.
3. Build an exam, open a slot, register as a candidate, take it, then release results as the Dean.
4. Expect gaps — write each one down as a `D-30…` row in `docs/STATUS.md` rather than fixing it inline.

**Done when:** one candidate completes an exam on production and sees a released result.

**Caution:** do this **after** Tasks 3–5 if the exam uses image questions, webcam proctoring, or a LAB profile — those
depend on R2, SMTP and the IP fix respectively. `REMOTE` + text-only questions is safe immediately.

---

## Explicitly not worth doing now

| Item                       | Why not                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| R-045 SEB, R-046 webcam    | blocked on real hardware (Windows SEB client, a mid-range Android)                                                                   |
| R-060 load, R-061 pen test | blocked on a staging host / a human tester                                                                                           |
| R-070 LCP budget           | a hero-image vs. LCP trade-off, already documented; not a bug                                                                        |
| R-049 replica              | needs the Supabase IPv4 add-on (Pro) or the 15-minute dump fallback                                                                  |
| A distinct "staff" role    | `staff@diu.demo` is a second `faculty_member`; a new role is a schema **and** `policy.ts` change — only do it if a real org needs it |
