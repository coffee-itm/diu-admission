#!/bin/bash
set -euo pipefail
umask 077
caller_path=$PATH
export PATH=/usr/bin:/bin
cd "$(dirname "$0")/.."
root=$PWD
native=${DIU_NATIVE_PREFIX:-/tmp/opencode/diu-native}
state=${DIU_NATIVE_STATE:-$native/state}
# No parent database, provider, SMTP, replica or dotenv settings in this stack.
if [[ ${1:-} != --clean ]]; then
  exec /usr/bin/env -i HOME="$HOME" PATH="$caller_path" DIU_NATIVE_STATE="$state" DIU_NATIVE_PREFIX="$native" \
    DIU_NATIVE_CHECKSUMS="${DIU_NATIVE_CHECKSUMS:-}" CI="${CI:-}" /bin/bash "$root/scripts/run-native.sh" --clean "$@"
fi
shift
action=${1:-status}
source "$root/scripts/provision-native.sh"
[[ $EUID != 0 ]] || die 'Run as a non-root user'
trusted_path "$state"
if [[ $action != status && $action != stop ]]; then
  trusted_path "$native"
  [[ -d $native && $(stat -c %u:%a "$native") == "$EUID:700" ]] || die "Need private mode-700 toolchain: $native"
  (
    cd "$native"
    trees=(bin pg)
    if [[ -e age || -L age ]]; then trees+=(age); fi
    for tree in "${trees[@]}"; do
      [[ -d $tree && ! -L $tree ]] || die "Unsafe native directory: $tree"
    done
    unsafe=$(find "${trees[@]}" \( ! -uid "$EUID" -o \( ! -type l -perm /022 \) \) -print -quit)
    [[ -z $unsafe ]] || die "Untrusted native file: $unsafe"
    # PostgreSQL and age links must stay inside the checked installation.
    while IFS= read -r -d '' link; do
      target=$(realpath -m "$link")
      [[ $target == "$native/pg/"* || $target == "$native/age/"* ]] || die "Unsafe native link: $link"
    done < <(find "${trees[@]}" -type l -print0)
    manifest=$root/deploy/native/linux-amd64.sha256
    if [[ -e installed.sha256 || -L installed.sha256 ]]; then
      manifest=$native/installed.sha256
      [[ -f $manifest && ! -L $manifest && $(stat -c %u:%a "$manifest") == "$EUID:600" ]] ||
        die 'Unsafe installed.sha256'
    fi
    [[ ${DIU_NATIVE_CHECKSUMS:-$manifest} == "$manifest" ]] || die "Expected checksum manifest: $manifest"
    for cmd in postgres initdb pg_ctl psql createdb pg_dump pg_restore valkey-server valkey-cli mailpit versitygw; do
      [[ -x bin/$cmd ]] && grep -Eq "^[[:xdigit:]]{64}  bin/$cmd$" "$manifest" || die "Missing pinned native tool: $cmd"
    done
    sha256sum --quiet --strict -c "$manifest"
  )
  export PATH="$native/bin:$caller_path"
fi
if [[ $action == setup ]]; then
  if [[ ! -d $state ]]; then mkdir -m 700 "$state"; fi
  [[ $(stat -c %u:%a "$state") == "$EUID:700" ]] || die 'Need private mode-700 state'
  [[ -f $state/.diu-native || -z $(ls -A "$state") ]] || { echo "Refusing unrecognized state directory"; exit 1; }
  touch "$state/.diu-native"
fi
if [[ $action != preflight ]]; then
  [[ -f $state/.diu-native && $(stat -c %u:%a "$state") == "$EUID:700" ]] || { echo 'Run scripts/setup-native.sh first (state must be mode 700)'; exit 1; }
  exec 9>"$state/lock"
  flock -n 9
fi
alive() {
  [[ -s $state/$1.pid ]] || return 1
  read -r pid birth < "$state/$1.pid"
  [[ $pid =~ ^[1-9][0-9]*$ && -r /proc/$pid/stat ]] &&
    awk -v t="$birth" '$22==t && $3!="Z" {ok=1} END{exit !ok}' "/proc/$pid/stat" 2>/dev/null
}
services=(candidate console api worker mailpit s3 test-valkey valkey postgres)
if [[ $action == stop || $action == status ]]; then
  for name in "${services[@]}"; do
    if ! alive "$name"; then echo "$name stopped"; continue; fi
    if [[ $action == status ]]; then echo "$name running ($pid)"; continue; fi
    # PostgreSQL fast shutdown, without executing anything from the installation.
    if [[ $name == postgres ]]; then kill -INT "$pid"
    else kill -TERM "$pid"; fi
    for i in {1..300}; do alive "$name" || break; sleep .1; done
    if alive "$name"; then echo "$name did not stop; dependencies left running"; exit 1; fi
    rm -f "$state/$name.pid"
  done
  exit 0
fi
[[ $action == preflight || $action == setup || $action == start ]] || { echo 'usage: run-native.sh preflight|setup|start|status|stop'; exit 2; }
for cmd in postgres initdb pg_ctl psql createdb pg_dump pg_restore valkey-server valkey-cli mailpit versitygw node pnpm curl ss; do
  command -v "$cmd" || { echo "Missing $cmd"; exit 1; }
done
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 && "pnpm@$(pnpm -v)" == "$(node -p 'require("./package.json").packageManager')" ]]
postgres --version | grep ' 17\.'
free_port() {
  if [[ -n $(ss -H -ltn "sport = :$1") ]]; then echo "Port $1 in use; refusing to attach" >&2; exit 1; fi
}
if [[ $action == preflight ]]; then
  for port in 15432 16379 16380 17070 11025 18025 13000 19464 15173 15174; do free_port "$port"; done
  exit 0
fi
if [[ $action == setup ]]; then
  for name in candidate console api worker; do
    if alive "$name"; then echo "Stop stack before rebuilding"; exit 1; fi
  done
  node scripts/env.mjs native
  pnpm install --frozen-lockfile 9>&-
fi
set -a
source "$state/local.env"
set +a
node --input-type=module -e "import {assertDisposable} from './scripts/test-targets.ts'; assertDisposable(process.env,'e2e')"
[[ $DATABASE_URL == "postgres://diu:$PGPASSWORD@127.0.0.1:15432/diu_e2e" && $PGHOST:$PGPORT == 127.0.0.1:15432 ]]
if [[ $action == setup ]]; then
  NODE_ENV=production pnpm build 9>&-
  node deploy/native/pages.mjs
  # A separate suite may build at the default origins while these portals are running.
  snapshot=$(mktemp -d "$state/build.XXXXXXXX")
  for app in candidate console; do cp -R "client/$app/dist" "$snapshot/$app"; done
  for app in api worker; do
    cp -R "server/$app/dist" "$snapshot/$app"
    cp "server/$app/package.json" "$snapshot/$app/"
    ln -s "$root/server/$app/node_modules" "$snapshot/$app/node_modules"
  done
  ln -s "$snapshot" "$snapshot.link"
  mv -Tf "$snapshot.link" "$state/build"
fi
for f in api/{server,cli,render-worker}.js worker/index.js {candidate,console}/_headers; do
  [[ -s $state/build/$f ]] || { echo "Missing $f: rerun setup"; exit 1; }
done
mkdir -p "$state"/{valkey,test-valkey,objects}
record() {
  awk '{print $1,$22}' "/proc/$2/stat" > "$state/$1.pid"
}
start() {
  local name=$1 port=$2
  shift 2
  if alive "$name"; then return; fi
  free_port "$port"
  nohup "$@" </dev/null >>"$state/$name.log" 2>&1 9>&- &
  record "$name" "$!"
  for i in {1..300}; do
    alive "$name" || break
    if [[ -n $(ss -H -ltn "sport = :$port") ]]; then return; fi
    sleep .1
  done
  echo "Failed to start $name; see $state/$name.log" >&2
  exit 1
}
if ! alive postgres; then
  free_port 15432
  if [[ ! -f $state/pg/PG_VERSION ]]; then
    initdb -D "$state/pg" -U diu --auth=scram-sha-256 --pwfile=<(echo "$PGPASSWORD") --locale=C.UTF-8
  fi
  pg_ctl -D "$state/pg" -o "-h 127.0.0.1 -p 15432 -k $state" -l "$state/postgres.log" -w start 9>&-
  record postgres "$(head -1 "$state/pg/postmaster.pid")"
fi
for name in valkey test-valkey; do
  port=16379
  if [[ $name == test-valkey ]]; then port=16380; fi
  echo "requirepass $VALKEY_PASSWORD" >"$state/$name.conf"
  start "$name" "$port" valkey-server "$state/$name.conf" --bind 127.0.0.1 --port "$port" --dir "$state/$name" \
    --appendonly yes --appendfsync always --maxmemory-policy noeviction
done
export ROOT_ACCESS_KEY_ID=$S3_ACCESS_KEY_ID ROOT_SECRET_ACCESS_KEY=$S3_SECRET_ACCESS_KEY
start s3 17070 versitygw --port 127.0.0.1:17070 --cors-allow-origin '*' posix "$state/objects"
if ! alive mailpit; then free_port 11025; fi
start mailpit 18025 mailpit --listen 127.0.0.1:18025 --smtp 127.0.0.1:11025 --database "$state/mail.db"
if [[ $action == setup ]]; then
  for db in diu_test diu_e2e diu_restore; do
    exists=$(psql -XAt -d postgres -c "select 1 from pg_database where datname='$db'")
    if [[ $exists != 1 ]]; then createdb "$db"; fi
  done
  export MIGRATIONS_DIR="$root/server/db/migrations"
  node "$state/build/api/cli.js" migrate
  node "$state/build/api/cli.js" seed
  echo "Ready: scripts/run-native.sh start"
  exit 0
fi
start worker 19464 node "$state/build/worker/index.js"
start api 13000 node "$state/build/api/server.js"
curl -fsS --retry 5 --retry-all-errors "$API_ORIGIN/v1/ready"
start candidate 15173 node deploy/native/serve.mjs candidate 15173
start console 15174 node deploy/native/serve.mjs console 15174
echo "Candidate $CANDIDATE_URL | Staff $CONSOLE_URL | Mailpit $MAILPIT_URL"
