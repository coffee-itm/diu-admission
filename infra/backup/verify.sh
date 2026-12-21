#!/usr/bin/env bash
# Weekly restore drill (§9 rule 3): compare the newest dump with its frozen source.
set -euo pipefail
: "${DATABASE_DIRECT_URL:?}" "${AGE_IDENTITY:?}" "${VERIFY_DATABASE_URL:?scratch database url}"
LATEST=$(ls -1 "${BACKUP_DIR:-/backups}"/diu-*.dump.zst.age | sort | tail -1)
source "$(dirname "$0")/connection.sh"
scratch
export PGTZ=UTC PGDATESTYLE=ISO PGCLIENTENCODING=UTF8
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
TSX="$ROOT/server/api/node_modules/.bin/tsx"
[[ -x $TSX ]] || { echo "Audit verification requires the installed workspace" >&2; exit 1; }
"$(dirname "$0")/restore.sh" "$LATEST"
live() ( pg_target "$DATABASE_DIRECT_URL"; psql -XAt -v ON_ERROR_STOP=1 "$@"; )
FAIL=0
for t in users exams sessions results session_answers audit_logs questions; do
  a=$(live -c "select count(*) from app.$t")
  b=$(psql -XAt -c "select count(*) from app.$t")
  printf '%-16s live=%-8s restored=%s\n' "$t" "$a" "$b"
  if [[ $a != "$b" ]]; then FAIL=1; fi
  if [[ $t == audit_logs ]]; then audit_count=$b; fi
done
# PostgreSQL's pretty deparser removes redundant grouping added by a dump/restore round trip.
for query in \
  "select sequencename,last_value from pg_sequences where schemaname='app' order by 1" \
  "select conrelid::regclass::text,conname,pg_get_constraintdef(oid,true),convalidated from pg_constraint where connamespace='app'::regnamespace order by 1,2,3" \
  "select id,status from app.sessions order by id" \
  "select id,status from app.exams order by id" \
  "select row_to_json(l) from app.audit_logs l order by id" \
  "select row_to_json(a) from app.audit_anchors a order by id"; do
  a=$(live -c "$query" | sha256sum)
  b=$(psql -XAt -c "$query" | sha256sum)
  [[ $a == "$b" ]] || { echo "Mismatch: $query"; FAIL=1; }
done
# Matching snapshots can both contain the same broken chain.
"$TSX" "$ROOT/infra/backup/verify-audit.mts" "$audit_count"
[ $FAIL -eq 0 ] && echo "verify: PASS ($LATEST)" || { echo "verify: FAIL"; exit 1; }
