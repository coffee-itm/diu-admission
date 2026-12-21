#!/usr/bin/env bash
# §9 layer 3: pg_dump -Fc → zstd → age (public key only on this host) → /backups + R2. Retention 30 daily + 12 monthly.
set -euo pipefail
umask 077
source "$(dirname "$0")/connection.sh"
: "${DATABASE_DIRECT_URL:?}" "${BACKUP_AGE_RECIPIENT:?}"
DIR=${BACKUP_DIR:-/backups}
TS=$(date -u +%Y%m%dT%H%M%SZ)
FILE="$DIR/diu-$TS.dump.zst.age"
mkdir -p "$DIR"
pg_target "$DATABASE_DIRECT_URL"
pg_dump --format=custom --no-owner --no-privileges --schema=app | zstd -q -9 -T2 | age -r "$BACKUP_AGE_RECIPIENT" > "$FILE.partial"
mv "$FILE.partial" "$FILE"
sha256sum "$FILE" > "$FILE.sha256"
echo "backup: wrote $FILE ($(du -h "$FILE" | cut -f1))"
if [[ ${REQUIRE_OFFSITE:-} == 1 ]]; then : "${S3_ENDPOINT:?}" "${S3_BUCKET:?}"; fi
if [ -n "${S3_ENDPOINT:-}" ] && [ -n "${S3_BUCKET:-}" ]; then
  export RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare RCLONE_CONFIG_R2_ENDPOINT="$S3_ENDPOINT" \
    RCLONE_CONFIG_R2_ACCESS_KEY_ID="$S3_ACCESS_KEY_ID" RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$S3_SECRET_ACCESS_KEY"
  rclone copy "$FILE" "r2:$S3_BUCKET/backups/"
  rclone copy "$FILE.sha256" "r2:$S3_BUCKET/backups/"
  echo "backup: uploaded to R2"
fi
# Retention: keep the newest N daily and the first dump of each of the last M months.
DAILY=${BACKUP_RETENTION_DAILY:-30}; MONTHLY=${BACKUP_RETENTION_MONTHLY:-12}
mapfile -t ALL < <(ls -1 "$DIR"/diu-*.dump.zst.age 2>/dev/null | sort -r)
declare -A KEEP=() DAYS=()
for f in "${ALL[@]}"; do
  day=$(basename "$f" | cut -c5-12)
  if [[ -z ${DAYS[$day]:-} && ${#DAYS[@]} -ge $DAILY ]]; then break; fi
  DAYS[$day]=1
  KEEP[$f]=1
done
declare -A MONTH; n=0
for f in $(printf '%s\n' "${ALL[@]}" | sort); do m=$(basename "$f" | cut -c5-10); if [ -z "${MONTH[$m]:-}" ]; then MONTH[$m]=$f; fi; done
for m in $(printf '%s\n' "${!MONTH[@]}" | sort -r | head -n "$MONTHLY"); do KEEP[${MONTH[$m]}]=1; done
for f in "${ALL[@]}"; do [ -n "${KEEP[$f]:-}" ] || rm -f "$f" "$f.sha256"; done
# Freshness signal for /system/health; use CLI auth via the environment.
if [ -n "${VALKEY_URL:-}" ]; then
  [[ $VALKEY_URL =~ ^redis://:([A-Za-z0-9_-]+)@127\.0\.0\.1:([0-9]+)(/([0-9]+))?$ ]] || exit 1
  export VALKEYCLI_AUTH=${BASH_REMATCH[1]} REDISCLI_AUTH=${BASH_REMATCH[1]}
  if ! out=$("${VALKEY_CLI:-valkey-cli}" -p "${BASH_REMATCH[2]}" -n "${BASH_REMATCH[4]:-0}" set diu:backup:last "$(date -u +%FT%TZ)" 2>&1) || [ "$out" != "OK" ]; then
    echo "backup: WARNING could not record diu:backup:last ($out)" >&2
  fi
fi
