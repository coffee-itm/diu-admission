#!/usr/bin/env bash
# Only generated credentials, a private cluster and local files. Never import .env.
set -euo pipefail
cd "$(dirname "$0")/../.."
exec env -i PATH="$PATH" HOME="$HOME" bash <<'DRILL'
set -euo pipefail
umask 077
work=$(mktemp -d)
cleanup() {
  if [[ -f $work/data/postmaster.pid ]]; then
    pg_ctl -D "$work/data" -m fast -w stop || return 1
  fi
  rm -rf -- "$work"
}
trap cleanup EXIT
export PGHOST=127.0.0.1 PGUSER=drill
PGPORT=$(node -e 'const s=require("node:net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')
PGPASSWORD=$(openssl rand -hex 24)
export PGPORT PGPASSWORD
echo "$PGPASSWORD" > "$work/password"
initdb -D "$work/data" -U "$PGUSER" --pwfile="$work/password" -A scram-sha-256 --locale=C -E UTF8 >/dev/null
pg_ctl -D "$work/data" -l "$work/log" -o "-h $PGHOST -p $PGPORT -k $work" -w start
[[ $(psql -XAt -d postgres -c 'show data_directory') == "$work/data" ]]
createdb diu_source
base="postgresql://$PGUSER:$PGPASSWORD@$PGHOST:$PGPORT"
export DATABASE_DIRECT_URL="$base/diu_source" VERIFY_DATABASE_URL="$base/diu_restore"
export AGE_IDENTITY="$work/identity" BACKUP_DIR="$work/valid"
age-keygen -o "$AGE_IDENTITY"
BACKUP_AGE_RECIPIENT=$(age-keygen -y "$AGE_IDENTITY")
export BACKUP_AGE_RECIPIENT
tsx=server/api/node_modules/.bin/tsx
"$tsx" server/db/src/migrate.ts
"$tsx" -e '
  import { createDb } from "./server/db/src/client"
  import { writeAudit } from "./server/api/src/core/audit"
  const {db, sql} = createDb(process.env.DATABASE_DIRECT_URL)
  async function seed() {
    for (const action of ["open", "close"])
      await writeAudit(db, {actorId:null, entity:"drill", action, diff:{nested:{z:1,a:true}}})
    await sql`insert into app.audit_anchors(id, last_audit_id, hash) select gen_random_uuid(), id, hash from app.audit_logs order by id desc limit 1`
  }
  seed().finally(() => sql.end())'
infra/backup/dump.sh
createdb diu_restore
infra/backup/verify.sh

reject() {
  local reason=$1 previous=$2
  psql -X -v ON_ERROR_STOP=1 -d postgres -c "alter database diu_restore rename to $previous"
  createdb diu_restore
  if infra/backup/verify.sh >"$work/result" 2>&1; then
    echo "Unexpected verification success: $reason" >&2
    exit 1
  fi
  grep -F "$reason" "$work/result" || { cat "$work/result"; exit 1; }
}
# Change the interior payload only: counts, head and stored hashes still agree.
psql -X -v ON_ERROR_STOP=1 -d diu_source -c "
  set local session_replication_role = replica;
  update app.audit_logs set action='changed' where id=(select min(id) from app.audit_logs);"
reject 'Mismatch: select row_to_json(l) from app.audit_logs' valid_restore
# Dump the damaged source too. Equality alone must never pass verification.
export BACKUP_DIR="$work/broken"
infra/backup/dump.sh
reject 'Audit chain failed: checked 2, broken at 1' mismatched_restore

# Exercise the deployed grants on the disposable, untampered restore.
export DIU_APP_OWNER_PASSWORD=$(openssl rand -hex 24) DIU_APP_RW_PASSWORD=$(openssl rand -hex 24)
export DIU_AI_READER_PASSWORD=$(openssl rand -hex 24) DIU_REPLICATOR_PASSWORD=$(openssl rand -hex 24)
psql -X -v ON_ERROR_STOP=1 -d valid_restore -c '
  CREATE ROLE postgres; CREATE ROLE anon; CREATE ROLE authenticated;' \
  -f server/db/sql/supabase-hardening.sql -f server/db/sql/grants.sql >/dev/null
preflight() {
  psql -X -v ON_ERROR_STOP=1 -d valid_restore -c 'SET ROLE app_rw' -f deploy/native/supabase-preflight.sql
}
preflight
psql -X -v ON_ERROR_STOP=1 -d valid_restore -c 'GRANT DELETE ON app.session_edit_receipts TO app_rw'
if preflight >"$work/result" 2>&1; then echo 'Unsafe grants passed preflight'; exit 1; fi
grep -F 'Check append-only grants' "$work/result"
DRILL
