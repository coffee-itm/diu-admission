#!/bin/bash
# Apply the release's forward-only migrations once with migration credentials. No runtime service is touched.
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin
if (( EUID == 0 )); then
  [[ $0 == /usr/local/lib/diu-deploy/migrate.sh ]] || exit 1
fi
source "$(dirname "$0")/common.sh"

sha=${1:-}
valid_sha "$sha" || die 'usage: deploy/native/migrate.sh <sha>'
[[ -n ${DATABASE_DIRECT_URL:-} ]] || die 'Load migration credentials: DATABASE_DIRECT_URL is required'
verified_database_url "$DATABASE_DIRECT_URL" 5432 || die 'Require direct Postgres with ?sslmode=verify-full'
[[ ${NODE_TLS_REJECT_UNAUTHORIZED:-1} != 0 && -z ${REPLICA_DATABASE_URL:-} ]] ||
  die 'Disabled TLS verification or replica override is forbidden'

root=${DIU_ROOT:-/opt/diu}
release_root=${RELEASE_ROOT:-$root/releases}
markers=${DIU_MARKERS:-$root/markers}
lock_dir=${DIU_LOCK_DIR:-/run/diu}
node=${DIU_NODE:-/usr/bin/node}
validate_tool node "$node"
drop=()
if (( EUID == 0 )); then
  uid=$(id -u diu-migrate)
  gid=$(id -g diu-migrate)
  (( uid > 0 && gid > 0 )) || die 'Need dedicated diu-migrate user'
  drop=(/usr/bin/setpriv --reuid="$uid" --regid="$gid" --clear-groups --no-new-privs)
fi

lock_deploy "$lock_dir"
release="$release_root/$sha"
validate_release "$release_root" "$sha"
ensure_private_dir "$markers"
marker=$(migration_marker "$markers" "$sha")
if [[ -e $marker || -L $marker ]]; then
  validate_marker "$markers" "$sha"
  echo "Already migrated $sha"
  exit 0
fi

(
  cd "$release/api"
  # Keep credentials off argv; discard inherited loaders, PG defaults and runtime secrets.
  mapfile -t inherited < <(compgen -e)
  export -n "${inherited[@]}"
  export PATH DATABASE_DIRECT_URL NODE_EXTRA_CA_CERTS NODE_ENV=production MIGRATIONS_DIR="$release/api/migrations"
  [[ $("${drop[@]}" "$node" -p 'process.versions.node.split(".")[0]') == 24 ]] || die 'Node 24 is required'
  exec "${drop[@]}" "$node" dist/migrate.ts
) 9>&- </dev/null

tmp=$(mktemp "$markers/.migrate.XXXXXXXX")
trap 'rm -f -- "$tmp"' EXIT
chmod 600 "$tmp"
printf '%s\n' "$sha" >"$tmp"
mv -Tf -- "$tmp" "$marker"
trap - EXIT
echo "Migrated $sha"
