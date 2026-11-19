#!/usr/bin/env bash
# Failover drill (R-049): measures how fast a marker row reaches the replica, then prints the switch steps.
# Staging only — never during an exam.
set -euo pipefail
: "${PRIMARY_URL:?}" "${REPLICA_URL:?}"
t0=$(date +%s); marker="drill-$(date +%s%N)"
psql "$PRIMARY_URL" -q -c "insert into app.settings(key, value) values ('$marker', '{}')"
for _ in $(seq 1 60); do
  [ "$(psql -tA "$REPLICA_URL" -c "select count(*) from app.settings where key='$marker'")" = "1" ] && break
  sleep 1
done
echo "marker replicated in $(( $(date +%s) - t0 ))s"
psql "$PRIMARY_URL" -q -c "delete from app.settings where key='$marker'"
echo "Switch steps: docs/runbooks/failover.md"
