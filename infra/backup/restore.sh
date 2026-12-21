#!/usr/bin/env bash
# Restore to an empty isolated scratch database only.
# Needs the PRIVATE age key (kept offline): AGE_IDENTITY=/path/to/key.txt
set -euo pipefail
source "$(dirname "$0")/connection.sh"
scratch
FILE=${1:?file}; : "${AGE_IDENTITY:?path to the age private key}"
[[ $(sha256sum "$FILE" | cut -d' ' -f1) == "$(cut -d' ' -f1 "$FILE.sha256")" ]]
[[ $(psql -XAt -c "select to_regnamespace('app') is null") == t ]] || { echo 'Scratch must be empty'; exit 1; }
psql -X -v ON_ERROR_STOP=1 -c 'create schema if not exists extensions; create extension if not exists citext; create extension if not exists vector;'
age -d -i "$AGE_IDENTITY" "$FILE" | zstd -dq | pg_restore --no-owner --no-privileges --single-transaction --exit-on-error --dbname "$PGDATABASE"
echo "restore: $FILE → done"
