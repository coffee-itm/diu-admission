# Backups and restore (R-036, §9 layer 3)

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

`verify.sh` checks row counts on 7 tables **and** that the restored audit-chain head hash equals the live row with
the same id (checksum). It exits non-zero on any mismatch, failed checksum file or failed decrypt.

```bash
AGE_IDENTITY=./diu-backup.key infra/backup/restore.sh /backups/diu-<ts>.dump.zst.age postgres://…/scratch
AGE_IDENTITY=./diu-backup.key VERIFY_DATABASE_URL=postgres://…/scratch infra/backup/verify.sh
```

Record each drill (date, file, PASS/FAIL, duration) below.

| Date       | Dump                                                                                                              | Result   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :--------- | :---------------------------------------------------------------------------------------------------------------- | :------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-18 | `diu-20261118T131854Z.dump.zst.age` (14.5 MB, from `diu_bench`: 30,003 users, 30k sessions/results, 360k answers) | **PASS** | Local Docker drill with the production `backup` image. Dump 6 s, restore + verify 4.7 s. Row counts equal on 7 tables, audit-chain head hash matches live. Negative checks: 1 flipped byte → `sha256sum` FAILED, exit 1; wrong age key → restore aborts. Repeat on staging against Supabase                                                                                                                              |
| 2026-11-23 | `diu-20261123T082807Z.dump.zst.age` (17.7 KB, live Supabase after R-072: 6 users, no exams yet)                   | **PASS** | First scheduled-path dump after enabling `BACKUP_AGE_RECIPIENT`; `sha256sum -c` OK. `verify.sh` restored it into a throwaway pgvector DB and all 7 row counts matched (6 users). No audit rows yet, so no head hash to compare. Scratch DB needed `extensions` schema (`citext`, `vector`) + role `app_rw` to match Supabase. Private key fetched from Gmail only for the drill, then shredded from the VM and container |
