# Failover to the replica (R-049) — NEEDS REWORK

> **The compose `pg-replica` service is gone (2026-11-22).** Supabase is the only database in every environment, so
> there is no local Postgres replica to fail over to, and the `replica` profile no longer exists. This runbook's
> setup step below is therefore stale: running it will fail with "no such service: pg-replica".
>
> R-049 needs a decision before it can be used again — either a replica hosted inside Supabase (its own read replica
> / the IPv4 add-on), or a restore-based failover from the encrypted dumps (§9 layer 3,
> [backup-restore.md](backup-restore.md)). The mechanics in "Switch" below largely still apply, since they operate on
> whatever `REPLICA_URL` you point them at, but nothing currently provisions that URL.

The replica was a logical-replication subscriber of the primary. The worker's `replicaHealth` job reports lag,
retained WAL and schema parity every minute (System health page). If the replica is down for more than 6 h it drops
the slot to protect the primary's disk.

## Set up

Not runnable as written (see the warning above); the old form was:

```bash
docker compose --profile replica up -d pg-replica      # service no longer exists
PRIMARY_URL=… REPLICA_URL=postgres://postgres:…@localhost:5433/diu \
SOURCE_DSN="host=<primary host> dbname=… user=replicator password=…" infra/replica/setup.sh
echo "REPLICA_DATABASE_URL=postgres://postgres:…@localhost:5433/diu" >> .env   # migrations now apply to both
```

Supabase: the replica needs the **direct** connection (IPv6, or the IPv4 add-on). Without it, use 15-minute dumps.

## Drill (staging)

The local throwaway-container drill (`infra/replica/local-switch-drill.sh`) was **removed** with the other Docker
database pieces: it needed a local primary, which no longer exists. Use a staging replica instead.

`PRIMARY_URL=… REPLICA_URL=… infra/replica/failover-drill.sh` prints how long a marker row takes to arrive.

## Switch (target: under 10 minutes)

1. Stop writers: `docker compose --profile prod stop api worker`
2. Promote the replica: `REPLICA_URL=… infra/replica/promote.sh`. It is idempotent and runs:
   - detach: `alter subscription diu_sub disable` → `set (slot_name = none)` → `drop subscription`. The dead primary is
     never contacted.
   - re-enable **every** disabled trigger in `app` (append-only, immutability guards).
   - `setval` **every** column-owned sequence past the replicated max. Logical replication doesn't copy sequences, and
     this includes `__migrations_id_seq`, so the next migration doesn't collide.
   - `select app.refresh_analytics()`. Materialized views aren't replicated.
3. (Covered by step 2.) It exits non-zero if any trigger is still disabled.
4. Point the app at it: `DATABASE_URL` and `DATABASE_DIRECT_URL` = the replica URL; unset `REPLICA_DATABASE_URL`.
5. Start: `docker compose --profile prod up -d api worker`. Hot exam state is in Valkey and survives; the next flush writes it to the new primary.

## Drill log

| Date       | Environment                                                                            | Marker delay | Switch time                                                                                                                               | Result                                                                                                                                                                                                                                                                                                      |
| :--------- | :------------------------------------------------------------------------------------- | :----------- | :---------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-11-18 | local dev (compose)                                                                    | 379 ms       | not run (steps 1–5)                                                                                                                       | replication + health check verified                                                                                                                                                                                                                                                                         |
| 2026-11-18 | isolated drill (2 containers + real API, 2,003 users / 2,000 results / 24,000 answers) | < 1 s        | **6.7 s** from `docker stop` of the primary to `/v1/ready` = 200 on the replica (scripted steps 1–5, excluding the decision to fail over) | **PASS**. Counts equal before the cut. After the switch, `create-admin` wrote audit row 2 (sequence fixed), `audit-verify` OK, `UPDATE app.audit_logs` rejected by `forbid_mutation()` (guards re-enabled). Found + fixed: `setup.sh` ran `CREATE SUBSCRIPTION` inside a `DO` block, which Postgres rejects |
