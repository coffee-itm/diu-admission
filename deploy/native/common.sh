#!/usr/bin/env bash
# Shared checks for the native release scripts. Source this file; do not execute it directly.

die() {
  echo "diu-deploy: $*" >&2
  exit 1
}

valid_sha() {
  [[ ${1:-} =~ ^[0-9a-f]{7,64}$ ]]
}

require_abs_path() {
  local path=${1:-}
  [[ $path =~ ^/[a-zA-Z0-9._/-]+$ && $path != */ && $path != *//* && $path != */../* && $path != */.. ]] ||
    die "Unsafe absolute path: $path"
}

# Reject symlinked, untrusted or writable existing path components. Missing trailing components are allowed so callers can
# create a private directory atomically. The sticky /tmp parent is the only exception.
check_path_chain() {
  local path=$1 part current='' owner mode
  local -a parts
  require_abs_path "$path"
  IFS=/ read -ra parts <<<"$path"
  for part in "${parts[@]:1}"; do
    current+=/$part
    [[ $part != . && $part != .. && ! -L $current ]] || die "Unsafe path component: $current"
    [[ -e $current ]] || continue
    [[ -d $current ]] || die "Expected directory: $current"
    read -r owner mode < <(stat -c '%u %a' "$current")
    if [[ $current == /tmp && $owner == 0 && $mode == 1777 ]]; then continue; fi
    [[ $owner == 0 || $owner == "$EUID" ]] && (( (8#$mode & 022) == 0 )) ||
      die "Untrusted path component: $current"
  done
}

ensure_private_dir() {
  local dir=$1
  check_path_chain "$dir"
  if [[ ! -e $dir ]]; then
    mkdir -m 700 "$dir" || die "Cannot create private directory: $dir"
  fi
  [[ -d $dir && ! -L $dir ]] || die "Expected private directory: $dir"
  read -r owner mode < <(stat -c '%u %a' "$dir")
  [[ $owner == "$EUID" || $owner == 0 ]] || die "Untrusted owner for $dir"
  [[ $mode == 700 ]] || die "Need mode 700: $dir"
}

assert_regular_file() {
  local file=$1
  [[ -f $file && ! -L $file ]] || die "Expected regular file: $file"
}

# Read one simple KEY=value from a systemd EnvironmentFile without evaluating it as shell.
read_env_value() {
  local file=$1 key=$2 line value
  [[ -r $file ]] || return 1
  line=$(awk -v k="$key" 'index($0, k "=") == 1 { v = substr($0, length(k) + 2) } END { print v }' "$file")
  [[ -n $line ]] || return 1
  value=$line
  if [[ $value == \"*\" && $value == *\" && ${#value} -ge 2 ]]; then
    value=${value:1:${#value}-2}
  elif [[ $value == \'*\' && $value == *\' && ${#value} -ge 2 ]]; then
    value=${value:1:${#value}-2}
  fi
  printf '%s' "$value"
}

validate_release() {
  local release_root=$1 sha=$2 release unsafe
  valid_sha "$sha" || die "Expected a hexadecimal release revision"
  check_path_chain "$release_root"
  [[ -d $release_root && ! -L $release_root ]] || die "Missing release root: $release_root"
  release="$release_root/$sha"
  [[ -d $release && ! -L $release ]] || die "Missing release: $release"
  # pnpm needs internal links. Resolve every link, including nested dependency links, before publication.
  unsafe=$(find "$release" \( ! -uid "$EUID" -o ! \( -type f -o -type d -o -type l \) \
    -o \( ! -type l -perm /7222 \) -o \( -type f -links +1 \) \) -print -quit) ||
    die 'Cannot inspect release'
  [[ -z $unsafe ]] || die "Unsafe release entry: $unsafe"
  find "$release" -type l -exec realpath -ez -- {} + | (
    while IFS= read -r -d '' target; do
      [[ $target == "$release/"* ]] || die 'Release symlink escapes tree'
    done
  ) || die 'Invalid release symlink'
  assert_regular_file "$release/REVISION"
  [[ $(cat "$release/REVISION") == "$sha" ]] || die "REVISION does not match $sha"
  local file
  for file in \
    api/dist/server.js \
    api/dist/migrate.ts \
    api/dist/render-worker.js \
    api/migrations/meta/_journal.json \
    worker/dist/index.js \
    candidate/index.html \
    console/index.html; do
    assert_regular_file "$release/$file"
    [[ -s $release/$file ]] || die "Empty release file: $file"
  done
}

migration_marker() {
  local marker_dir=$1 sha=$2
  printf '%s/%s.migrated' "$marker_dir" "$sha"
}

validate_marker() {
  local marker_dir=$1 sha=$2 marker owner mode
  ensure_private_dir "$marker_dir"
  marker=$(migration_marker "$marker_dir" "$sha")
  assert_regular_file "$marker"
  read -r owner mode < <(stat -c '%u %a' "$marker")
  [[ $owner == "$EUID" || $owner == 0 ]] || die "Untrusted migration marker owner: $marker"
  [[ $mode == 600 ]] || die "Migration marker must be mode 600: $marker"
  printf '%s\n' "$sha" | cmp -s - "$marker" || die "Migration marker is not bound to $sha"
}

atomic_symlink() {
  local target=$1 link=$2 dir base tmp
  require_abs_path "$target"
  require_abs_path "$link"
  dir=$(dirname "$link")
  base=$(basename "$link")
  [[ -d $dir && ! -L $dir ]] || die "Missing link directory: $dir"
  [[ ! -d $link || -L $link ]] || die "Refusing to replace directory: $link"
  tmp="$dir/.$base.tmp.$$"
  rm -f -- "$tmp"
  ln -s -- "$target" "$tmp"
  if ! mv -Tf -- "$tmp" "$link"; then
    rm -f -- "$tmp"
    die "Could not update symlink: $link"
  fi
}

link_target() {
  local link=$1 target
  [[ -L $link ]] || return 1
  target=$(readlink -- "$link") || return 1
  printf '%s' "$target"
}

validate_current_link() {
  local link=$1 release_root=$2 target base
  [[ -e $link || -L $link ]] || return 1
  [[ -L $link ]] || die "Active release path is not a symlink: $link"
  target=$(link_target "$link") || die "Unreadable release link: $link"
  base=$(basename "$target")
  valid_sha "$base" && [[ $target == "$release_root/$base" ]] ||
    die "Active release escapes release root: $target"
  printf '%s' "$target"
}

lock_deploy() {
  local lock_dir=$1
  ensure_private_dir "$lock_dir"
  exec 9>"$lock_dir/deploy.lock"
  flock -n 9 || die 'Another migration, activation or rollback is in progress'
}

validate_tool() {
  local name=$1 path=$2 owner mode
  require_abs_path "$path"
  check_path_chain "$(dirname "$path")"
  assert_regular_file "$path"
  read -r owner mode < <(stat -c '%u %a' "$path")
  [[ -x $path && ( $owner == 0 || $owner == "$EUID" ) ]] && (( (8#$mode & 022) == 0 )) ||
    die "Unsafe executable $name: $path"
}

verified_database_url() {
  [[ $1 =~ ^postgres(ql)?://[a-zA-Z0-9._%~-]+:[a-zA-Z0-9._%~-]+@[a-zA-Z0-9.-]+:$2/[a-zA-Z0-9_-]+\?sslmode=verify-full$ ]]
}

stop_services() {
  local systemctl=$1 unit
  for unit in diu-worker.service diu-api.service; do
    # Also cancel scheduled automatic restarts while the release link changes.
    "$systemctl" stop "$unit" || die "Failed to stop $unit"
  done
}

runtime_port() {
  local file=$1 port
  port=$(read_env_value "$file" PORT || true)
  port=${port:-3000}
  [[ $port =~ ^[1-9][0-9]{0,4}$ ]] && (( port <= 65535 )) || die "Invalid PORT in runtime environment"
  printf '%s' "$port"
}

wait_api_ready() {
  local systemctl=$1 curl=$2 runtime_env=$3 timeout=$4 port deadline
  port=$(runtime_port "$runtime_env")
  deadline=$((SECONDS + timeout))
  while (( SECONDS < deadline )); do
    if "$systemctl" is-failed --quiet diu-api.service; then return 1; fi
    if "$systemctl" is-active --quiet diu-api.service &&
      "$curl" -fsS --max-time 2 "http://127.0.0.1:$port/v1/ready" 2>/dev/null | grep -Eq '"ready"[[:space:]]*:[[:space:]]*true'; then
      return 0
    fi
    sleep 1
  done
  return 1
}

valid_valkey_url() {
  [[ $1 =~ ^redis://:([A-Za-z0-9_-]+)@127\.0\.0\.1:([1-9][0-9]{0,4})(/([0-9]+))?$ ]] &&
    (( BASH_REMATCH[2] <= 65535 ))
}

validate_readiness_config() {
  verified_database_url "$(read_env_value "$1" DATABASE_URL)" 6543 ||
    die 'Runtime requires verified Postgres TLS on the transaction pool'
  [[ $(read_env_value "$1" NODE_TLS_REJECT_UNAUTHORIZED || true) != 0 &&
    -z $(read_env_value "$1" REPLICA_DATABASE_URL || true) &&
    -z $(read_env_value "$1" DATABASE_DIRECT_URL || true) ]] || die 'Unsafe runtime database settings'
  runtime_port "$1" >/dev/null
  valid_valkey_url "$(read_env_value "$1" VALKEY_URL)" ||
    die 'Runtime VALKEY_URL must be authenticated loopback Valkey'
}

wait_worker_ready() {
  local systemctl=$1 valkey_cli=$2 runtime_env=$3 timeout=$4 since=$5
  local password port db deadline out
  valid_valkey_url "$(read_env_value "$runtime_env" VALKEY_URL)" || return 1
  password=${BASH_REMATCH[1]}
  port=${BASH_REMATCH[2]}
  db=${BASH_REMATCH[4]:-0}
  deadline=$((SECONDS + timeout))
  while (( SECONDS < deadline )); do
    if "$systemctl" is-failed --quiet diu-worker.service; then return 1; fi
    if "$systemctl" is-active --quiet diu-worker.service; then
      out=$(REDISCLI_AUTH="$password" VALKEYCLI_AUTH="$password" timeout 2 "$valkey_cli" \
        -h 127.0.0.1 -p "$port" -n "$db" GET diu:worker:heartbeat 2>/dev/null || true)
      if [[ $out =~ ^[0-9]+$ ]] && (( out >= since )); then return 0; fi
    fi
    sleep 1
  done
  return 1
}

start_and_wait() {
  local systemctl=$1 curl=$2 valkey_cli=$3 runtime_env=$4 timeout=$5
  local since
  "$systemctl" daemon-reload || return 1
  "$systemctl" start diu-api.service || return 1
  wait_api_ready "$systemctl" "$curl" "$runtime_env" "$timeout" || return 1
  since=$(date +%s%3N)
  "$systemctl" start diu-worker.service || return 1
  wait_worker_ready "$systemctl" "$valkey_cli" "$runtime_env" "$timeout" "$since" || return 1
}
