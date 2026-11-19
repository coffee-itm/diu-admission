#!/usr/bin/env bash
# Failover switch steps 2–3 (docs/runbooks/failover.md): turn the logical-replication subscriber into a writable
# primary. Idempotent. Run only after the writers (api, worker) are stopped.
#   REPLICA_URL  the replica that becomes the new primary
set -euo pipefail
: "${REPLICA_URL:?}"
q() { psql "$REPLICA_URL" -v ON_ERROR_STOP=1 -qtA "$@"; }

echo "1/4 detach from the old primary"
if [ "$(q -c "select count(*) from pg_subscription where subname = 'diu_sub'")" = "1" ]; then
  # slot_name = none: the old primary may be unreachable, so don't try to drop its slot.
  q -c "alter subscription diu_sub disable"
  q -c "alter subscription diu_sub set (slot_name = none)"
  q -c "drop subscription diu_sub"
fi

echo "2/4 re-enable every disabled trigger in schema app (append-only + immutability guards)"
q -c "do \$\$ declare r record; begin
  for r in select c.relname as tbl, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'app' and not t.tgisinternal and t.tgenabled = 'D' loop
    execute format('alter table app.%I enable trigger %I', r.tbl, r.tgname);
  end loop; end \$\$;"

echo "3/4 move every column-owned sequence past the replicated max (logical replication doesn't copy sequences)"
q -c "do \$\$ declare r record; begin
  for r in select s.relname as seq, t.relname as tbl, a.attname as col
           from pg_class s join pg_namespace n on n.oid = s.relnamespace
           join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
           join pg_class t on t.oid = d.refobjid
           join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
           where s.relkind = 'S' and n.nspname = 'app' loop
    execute format('select setval(%L, coalesce((select max(%I) from app.%I), 0) + 1, false)', 'app.' || r.seq, r.col, r.tbl);
  end loop; end \$\$;"

echo "4/4 rebuild the analytics views from the replicated rows"
q -c "select app.refresh_analytics()" >/dev/null

disabled=$(q -c "select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'app' and not t.tgisinternal and t.tgenabled = 'D'")
[ "$disabled" = "0" ] || { echo "promote: $disabled triggers still disabled" >&2; exit 1; }
echo "promote: done. Point DATABASE_URL + DATABASE_DIRECT_URL at the replica, unset REPLICA_DATABASE_URL, start api + worker."
