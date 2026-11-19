#!/usr/bin/env bash
# Restore a dump into any Postgres: restore.sh <file.dump.zst.age> <target-url>
# Needs the PRIVATE age key (kept offline): AGE_IDENTITY=/path/to/key.txt
set -euo pipefail
FILE=${1:?file}; TARGET=${2:?target database url}; : "${AGE_IDENTITY:?path to the age private key}"
[ -f "$FILE.sha256" ] && sha256sum -c "$FILE.sha256"
psql "$TARGET" -v ON_ERROR_STOP=1 -c 'create extension if not exists citext; create extension if not exists vector;'
age -d -i "$AGE_IDENTITY" "$FILE" | zstd -dq | pg_restore --no-owner --no-privileges --clean --if-exists --dbname "$TARGET"
echo "restore: $FILE → done"
