# Sydney → Ireland Database Migration Plan (R-072)

Status: **Completed (2026-12-21) — Sydney retained untouched as cold backup/rollback; `diu-api`, `diu-worker`, and tunnel remain stopped/private.**

Goal: move the production DIU Admission PostgreSQL database from Supabase **Sydney** (`ap-southeast-2`) to Supabase **Ireland** (`eu-west-1`) on the free plan, staying **native on systemd** on the existing Contabo VPS (no new VPS, no Docker switch). Sydney stays completely untouched as the backup and rollback target.

## Verified baseline (2026-12-21 read-only audit)

| Item                            | Sydney (`pzxlbkpffpeqwvjiylvt`)                               | Ireland (`hmgtfhgdmuhyficpkynx`)                                 |
| ------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------- |
| Region                          | `ap-southeast-2`                                              | `eu-west-1`                                                      |
| Host                            | `aws-1-ap-southeast-2.pooler.supabase.com`                    | `aws-1-eu-west-1.pooler.supabase.com`                            |
| Postgres version                | `17.12` (`aarch64`)                                           | `17.12` (`x86_64`)                                               |
| Measured query latency from VPS | 290–489 ms                                                    | 27–43 ms (~12× faster)                                           |
| Target DB (`postgres`) state    | 32 `app` tables, 8 migrations                                 | Empty (`public` schema only)                                     |
| Trial DB (`diu_ie_trial`)       | N/A                                                           | Isolated synthetic trial (`diu_ie_trial_rw` `NOLOGIN`)           |
| Extensions                      | `citext 1.6`, `pgcrypto 1.3`, `uuid-ossp 1.1`, `vector 0.8.2` | `pgcrypto 1.3`, `uuid-ossp 1.1` (**missing `citext`, `vector`**) |
| Roles                           | `app_owner`, `app_rw` (login enabled)                         | None yet                                                         |
| Storage bucket                  | `diu-admission-private` (`ap-southeast-2`)                    | Not created (can stay in Sydney initially)                       |

Sydney row counts to match 1:1 after restore:

- `app.__migrations`: **8**
- `app.users`: **7**
- `app.faculties`: **5**
- `app.departments`: **13**
- `app.programs`: **13**
- `app.questions`: **219**
- `app.question_options`: **876**
- `app.exams`: **1**
- `app.registrations`: **1**
- `app.sessions`: **1**
- `app.session_answers`: **4**
- `app.results`: **1**
- `app.audit_logs`: **12**

## Safety rules

- Never modify, truncate, or drop anything in **Sydney**.
- Never copy data from `diu_ie_trial` into Ireland's default `postgres` database.
- Keep all credentials in root-only `/etc/diu/` or `0600` files under `~/.config/diu-admission/`; never commit or print secrets.
- Keep the Contabo VPS services (`diu-api`, `diu-worker`, tunnel) stopped/private until verification passes.

## Step-by-step migration

1. **Take a fresh encrypted backup of Sydney**
   - Run the existing encrypted backup script against Sydney (`app` schema, custom format, `age`-encrypted).
   - Verify SHA-256 checksum, decryption, and `pg_restore --list` across all 32 tables.

2. **Prepare Ireland `postgres` database**
   - Enable missing extensions as `postgres`: `citext` and `vector`.
   - Generate new strong random passwords for `app_owner` and `app_rw` (stored in root-only files outside Git).
   - Run the repository Supabase hardening bootstrap (`app_owner`, `app_rw`, `diu_pub` role if required, revoke excess `CREATE` on database from `app_rw`).

3. **Restore Sydney dump into Ireland `postgres` database**
   - Restore the verified `app` schema dump into Ireland `postgres` with `ON_ERROR_STOP=1` and proper ownership (`app_owner`).
   - Re-apply grants and RLS policies (`app_rw` runtime access only, matching Sydney).
   - Confirm `diu_ie_trial` remains isolated and `diu_ie_trial_rw` stays `NOLOGIN`.

4. **Verify data parity and app compatibility (read-only checks)**
   - Compare **all 32 table row counts and content digests** between Sydney and Ireland (must match 100%).
   - Confirm `app.__migrations` has all **8** expected migration hashes.
   - Verify the **12-entry `app.audit_logs` hash chain** passes.
   - Verify runtime login as `app_rw` through Supavisor **port 6543** over verified TLS (`verify-full` with `/etc/diu/supabase-ca.pem`) and Node `postgres` driver.
   - Confirm the existing `APP_ENCRYPTION_KEY` in `/etc/diu/runtime.env` decrypts the restored session key without error.

5. **Switch protected runtime config (keeping backup)**
   - Save a timestamped backup copy of `/etc/diu/runtime.env` (root-only `0600`).
   - Update only `DATABASE_URL` (Supavisor `:6543`) and direct migration URL (if configured) to Ireland `app_rw` / `app_owner`.
   - Leave `S3_*` pointing at `diu-admission-private` in Sydney for now (Storage is not on the exam autosave hot path).
   - Validate configuration and run private `/v1/ready` + smoke check against Ireland with no public traffic.

6. **Clean up & next step**
   - Keep Sydney untouched as a cold backup/rollback target until post-cutover verification and staff MFA re-enrollment complete.
   - Update `docs/STATUS.md` and `docs/load-test.md` with migration verification results.
   - Note: `diu_ie_trial` can be dropped later after approval to free space.

## Rollback plan

If any verification check fails or unexpected behavior appears after switching `/etc/diu/runtime.env`:

1. Restore the timestamped backup of `/etc/diu/runtime.env` pointing back to Sydney.
2. Restart `diu-api` and `diu-worker` (if started).
3. Verify `/v1/ready` against Sydney. Because Sydney is never altered during migration, rollback takes under 1 minute with zero data loss.

## Separate code item (PR #45)

The verified optimization + `flushServed` bug-fix edits are currently uncommitted on branch `feat/r072-native-deployment`:

- `server/api/src/modules/sessions/service.ts`
- `server/api/src/core/sessions.ts`
- `server/api/src/core/finalize.ts`
- `server/api/src/core/sessions.test.ts`
- `server/api/test/session.test.ts`
- `deploy/native/diu-api.service`
- `deploy/native/diu-valkey.service`
- `docs/load-test.md`
- `docs/STATUS.md`

Commit and push those with the task ID (`R-072`) when ready so [PR #45](https://github.com/coffee-itm/diu-admission/pull/45) CI checks the optimized code and builds the next release artifact.
