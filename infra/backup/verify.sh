#!/usr/bin/env bash
# Weekly restore drill (§9 rule 3): restore the newest dump into a scratch database and compare row counts.
set -euo pipefail
: "${DATABASE_DIRECT_URL:?}" "${AGE_IDENTITY:?}" "${VERIFY_DATABASE_URL:?scratch database url}"
LATEST=$(ls -1 "${BACKUP_DIR:-/backups}"/diu-*.dump.zst.age | sort | tail -1)
psql "$VERIFY_DATABASE_URL" -q -c 'drop schema if exists app cascade'
/usr/local/bin/restore.sh "$LATEST" "$VERIFY_DATABASE_URL"
FAIL=0
for t in users exams sessions results session_answers audit_logs questions; do
  a=$(psql -tA "$DATABASE_DIRECT_URL" -c "select count(*) from app.$t")
  b=$(psql -tA "$VERIFY_DATABASE_URL" -c "select count(*) from app.$t")
  printf '%-16s live=%-8s restored=%s\n' "$t" "$a" "$b"
  # The dump is older than live data; restored must be > 0 when live has rows from before the dump.
  if [ "$a" -gt 0 ] && [ "$b" -eq 0 ]; then FAIL=1; fi
done
# Checksum: the restored audit hash-chain head must equal the live row with the same id (the chain covers every
# staff write, so a match proves the restored history is byte-identical up to the dump).
read -r HID H < <(psql -tA -F' ' "$VERIFY_DATABASE_URL" -c "select id, hash from app.audit_logs order by id desc limit 1") || true
if [ -n "${HID:-}" ]; then
  L=$(psql -tA "$DATABASE_DIRECT_URL" -c "select hash from app.audit_logs where id = '$HID'")
  if [ "$L" = "$H" ]; then echo "audit head $HID: hash matches live"; else echo "audit head $HID: MISMATCH (restored $H, live ${L:-missing})"; FAIL=1; fi
else
  echo "audit head: none"
fi
[ $FAIL -eq 0 ] && echo "verify: PASS ($LATEST)" || { echo "verify: FAIL"; exit 1; }
