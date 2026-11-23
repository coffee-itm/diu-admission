#!/usr/bin/env bash
# §9 layer 2 (R-049): make a replica a logical-replication subscriber of the primary. Host-agnostic: pass any
# REPLICA_URL (the compose pg-replica service is gone — see the warning in docs/runbooks/failover.md).
#   PRIMARY_URL  direct (non-pooled) connection to the primary · REPLICA_URL  the local replica
#   SOURCE_DSN   how the REPLICA reaches the primary (libpq string: host=… dbname=… user=… password=…)
set -euo pipefail
: "${PRIMARY_URL:?}" "${REPLICA_URL:?}" "${SOURCE_DSN:?}"
cd "$(dirname "$0")/../.."
echo "1/4 migrations on the replica (schema changes don't replicate)"
DATABASE_DIRECT_URL="$REPLICA_URL" pnpm --filter @diu/db migrate
echo "2/4 replica: guard triggers off for the apply worker (rows arrive already validated by the primary)"
psql "$REPLICA_URL" -v ON_ERROR_STOP=1 -q -c "alter table app.session_events disable trigger session_events_append_only; alter table app.audit_logs disable trigger audit_logs_append_only; alter table app.questions disable trigger questions_immutable_when_approved; alter table app.question_options disable trigger question_options_immutable;"
echo "3/4 primary: publication on durable tables"
psql "$PRIMARY_URL" -v ON_ERROR_STOP=1 -q -c "do \$\$ begin if not exists (select 1 from pg_publication where pubname='diu_pub') then create publication diu_pub for tables in schema app; end if; end \$\$;"
echo "4/4 replica: subscription (initial copy + streaming)"
# CREATE SUBSCRIPTION that creates a slot can't run inside a DO block/function, so check existence here.
if [ "$(psql "$REPLICA_URL" -tA -c "select count(*) from pg_subscription where subname = 'diu_sub'")" = "0" ]; then
  psql "$REPLICA_URL" -v ON_ERROR_STOP=1 -q -v dsn="$SOURCE_DSN" <<'SQL'
create subscription diu_sub connection :'dsn' publication diu_pub with (slot_name = 'diu_replica', copy_data = true);
SQL
fi
psql "$REPLICA_URL" -c "select subname, latest_end_time from pg_stat_subscription;"
echo "Subscribed. Set REPLICA_DATABASE_URL so migrations apply to both and the worker reports lag."
