# Backups and restore (R-036, §9 layer 3)

Native: install `diu-backup.service`, `diu-backup.timer` (02:15 UTC) and `diu-exam-backup.timer` (hourly :05).
Enable the nightly timer permanently. Configure protected `/etc/diu/backup.env` with `DATABASE_DIRECT_URL`
(read-only backup role, explicit port and URL-safe password, verified TLS), `PGSSLROOTCERT`, `BACKUP_AGE_RECIPIENT`,
`VALKEY_URL` and separate scoped backup `S3_*` credentials. Install PG17 tools, zstd, age, rclone and valkey-cli.
State: `/var/lib/diu-backup`. Alert on failed timers/upload and stale backups. Apply equivalent off-site lifecycle
and preserve monthly copies. Keep age identity and record encryption keys separately off host.

Run weekly on an isolated recovery host with a fresh empty loopback `diu_restore` database, PG17 with pgvector,
required roles and matching extension schemas. Copy encrypted dump and SHA sidecar, set `BACKUP_DIR`,
`AGE_IDENTITY`, `VERIFY_DATABASE_URL` and a frozen source `DATABASE_DIRECT_URL` in protected environment files.
Use `infra/backup/verify.sh` against that same snapshot; comparisons to an advancing primary may fail. For a
local frozen drill, after sourcing `local.env`, set `DATABASE_DIRECT_URL=$DATABASE_URL` and
`VERIFY_DATABASE_URL=${DATABASE_URL%/*}/diu_restore` on the isolated cluster. Export both URLs, use a fresh
`BACKUP_DIR`, unset `S3_*`, `REQUIRE_OFFSITE` and `VALKEY_URL`, then run `infra/backup/dump.sh` first.
Run verification from a trusted checkout of the matching revision with Node 24 and `pnpm install --frozen-lockfile`.
The verifier refuses to overwrite an existing `app` schema. Separately check off-database anchors with the
compiled `audit-verify` CLI configured for the restore and read-only object storage, compare all object hashes
against the frozen manifest, test exam/session states and record RTO/RPO.

### Historical Compose schedule

- `backup` container (prod profile): nightly `dump.sh` at 02:15, hourly while `/backups/.exam-window` exists,
  weekly `verify.sh` (Sunday 04:30).
- Dumps: `pg_dump -Fc` of schema `app` → zstd → **age** encrypted to `BACKUP_AGE_RECIPIENT` → `/backups` + R2.
  Retention: 30 daily + 12 monthly.
- The **private** age key is never on the host (password manager).

## Generate the key pair (once)

```bash
age-keygen -o diu-backup.key        # store this file in the password manager, then delete it from disk
grep public diu-backup.key           # → put the "age1…" value in BACKUP_AGE_RECIPIENT
```

## Restore drill

`verify.sh` compares seven table counts, sequence names and last values, exam and session IDs and statuses,
and constraints by relation, name, definition and validation state. PostgreSQL's `pg_get_constraintdef(oid,true)`
ignores redundant parentheses introduced during restore while preserving meaningful grouping. Use matching
PostgreSQL versions and search paths on both sides. The verifier compares SHA-256 digests of all audit rows
and database anchors in ID order, recomputes the restored chain from genesis using the API's `verifyAuditChain`,
checks the verified count and validates every database anchor against its row. Any mismatch, missing verifier,
query error, failed checksum or failed decryption exits non-zero.

### Disposable CI drill

After workspace installation and native provisioning, run as a non-root user with `zstd` and `openssl`:

```bash
PATH="/tmp/opencode/diu-native/bin:$PATH" bash infra/backup/drill.sh
```

The script clears inherited service settings, generates credentials and an age key, starts a temporary
loopback PostgreSQL cluster on a dynamic port, checks its data directory and migrates a fresh source.
It restores into a new database for each case and removes the cluster and key on exit. On 2026-12-20 the
local drill verified two events and one anchor, rejected an earlier payload change with the head intact,
and rejected a matching corrupted dump at row 1. This covers database recovery only; R2 remains a separate drill.

### Manual recovery commands

```bash
# Choose one per fresh scratch database, after exporting protected settings above:
infra/backup/restore.sh "$BACKUP_DIR/diu-${ts}.dump.zst.age"
infra/backup/verify.sh
```

Record each drill (date, file, PASS/FAIL, duration) below.

**2026-12-20 — PASS (R-072, isolated native PostgreSQL 17.12).** `diu-20261220T091820Z.dump.zst.age`:
dump 0.57 s, restore and verify 6.65 s. All seven counts matched (1 user, 219 questions, other tables empty;
no audit head). The original `candidate_gpa_ck` with `BETWEEN` passed after restore. Changing only the
isolated source's SSC GPA upper bound from 5 to 6 and restoring the same dump into fresh scratch produced
a constraint mismatch (exit 1).

| Date       | Dump                                                                                                              | Result   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :--------- | :---------------------------------------------------------------------------------------------------------------- | :------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-18 | `diu-20261118T131854Z.dump.zst.age` (14.5 MB, from `diu_bench`: 30,003 users, 30k sessions/results, 360k answers) | **PASS** | Local Docker drill with the production `backup` image. Dump 6 s, restore + verify 4.7 s. Row counts equal on 7 tables, audit-chain head hash matches live. Negative checks: 1 flipped byte → `sha256sum` FAILED, exit 1; wrong age key → restore aborts. Repeat on staging against Supabase                                                                                                                              |
| 2026-11-23 | `diu-20261123T082807Z.dump.zst.age` (17.7 KB, live Supabase after R-072: 6 users, no exams yet)                   | **PASS** | First scheduled-path dump after enabling `BACKUP_AGE_RECIPIENT`; `sha256sum -c` OK. `verify.sh` restored it into a throwaway pgvector DB and all 7 row counts matched (6 users). No audit rows yet, so no head hash to compare. Scratch DB needed `extensions` schema (`citext`, `vector`) + role `app_rw` to match Supabase. Private key fetched from Gmail only for the drill, then shredded from the VM and container |
