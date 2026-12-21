#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=$(cd "$(dirname "$0")/../.." && pwd)
tmp=$(mktemp -d /tmp/diu-native-deploy-test.XXXXXX)
trap 'chmod -R u+w "$tmp"; rm -rf -- "$tmp"' EXIT
stub=$tmp/stub
root=$tmp/root
mkdir -p "$stub" "$root/releases"
chmod 700 "$tmp" "$stub" "$root"

cat >"$stub/node" <<'EOF'
#!/usr/bin/env bash
if [[ ${1:-} == -p ]]; then echo 24; exit 0; fi
if [[ ${1:-} == dist/migrate.ts ]]; then
  [[ $EUID != 0 && -z ${NODE_OPTIONS:-} && -z ${DATABASE_URL:-} && -n ${DATABASE_DIRECT_URL:-} ]] || exit 1
  state=$(dirname "$0")
  printf 'migrate cwd=%s migrations=%s\n' "$PWD" "${MIGRATIONS_DIR:-}" >>"$state/node.log"
  [[ -e $state/fail ]] && exit 1
  exit 0
fi
exit 1
EOF
cat >"$stub/systemctl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cmd=$1; shift
mkdir -p "$STUB_STATE/units"
case $cmd in
  daemon-reload) exit 0 ;;
  is-active)
    unit=${!#}
    [[ -f $STUB_STATE/units/$unit ]] && [[ $(cat "$STUB_STATE/units/$unit") == active ]]
    ;;
  is-failed)
    unit=${!#}
    [[ -f $STUB_STATE/units/$unit ]] && [[ $(cat "$STUB_STATE/units/$unit") == failed ]]
    ;;
  stop)
    unit=$1
    rm -f "$STUB_STATE/units/$unit"
    echo "stop $unit" >>"$STUB_STATE/systemctl.log"
    ;;
  start)
    unit=$1
    if [[ ${START_FAIL:-} == "$unit" ]]; then
      echo failed >"$STUB_STATE/units/$unit"
      echo "start-fail $unit" >>"$STUB_STATE/systemctl.log"
      exit 1
    fi
    echo active >"$STUB_STATE/units/$unit"
    echo "start $unit" >>"$STUB_STATE/systemctl.log"
    ;;
  *) exit 2 ;;
esac
EOF
cat >"$stub/curl" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
url=${!#}
current=$(basename "$(readlink "$STUB_CURRENT" 2>/dev/null || true)")
if [[ ${API_FAIL_SHA:-} == "$current" ]]; then exit 22; fi
if [[ $url == */v1/ready ]]; then printf '{"data":{"ready":true}}\n'; else exit 22; fi
EOF
cat >"$stub/valkey-cli" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
current=$(basename "$(readlink "$STUB_CURRENT" 2>/dev/null || true)")
if [[ ${WORKER_FAIL_SHA:-} == "$current" ]]; then exit 1; fi
# Simulate a fresh worker heartbeat.
printf '%s\n' "$(( $(date +%s%3N) + 10 ))"
EOF
chmod 700 "$stub/node" "$stub/systemctl" "$stub/curl" "$stub/valkey-cli"

export STUB_STATE=$tmp/stubstate
mkdir -m 700 "$STUB_STATE"
export STUB_CURRENT=$root/current
printf 'PORT=3000\nVALKEY_URL=redis://:secret@127.0.0.1:16379/0\nDATABASE_URL=postgres://app:pw@db.example.org:6543/diu?sslmode=verify-full\n' >"$root/runtime.env"
chmod 600 "$root/runtime.env"

export DIU_ROOT=$root
export RELEASE_ROOT=$root/releases
export DIU_MARKERS=$root/markers
export DIU_LOCK_DIR=$root/lock
export DIU_CURRENT=$root/current
export DIU_PREVIOUS=$root/previous
export DIU_RUNTIME_ENV=$root/runtime.env
export DIU_SYSTEMCTL=$stub/systemctl
export DIU_CURL=$stub/curl
export DIU_VALKEY_CLI=$stub/valkey-cli
export DIU_NODE=$stub/node
export DIU_READY_TIMEOUT=2
export DATABASE_DIRECT_URL='postgres://migrator:pw@db.example.org:5432/diu?sslmode=verify-full'

A=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
B=bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
C=cccccccccccccccccccccccccccccccccccccccc

make_release() {
  local sha=$1 dir="$tmp/build/$1"
  mkdir -p "$dir/api/dist" "$dir/api/migrations/meta" "$dir/worker/dist" "$dir/candidate" "$dir/console"
  printf '%s\n' "$sha" >"$dir/REVISION"
  for f in api/dist/server.js api/dist/migrate.ts api/dist/render-worker.js api/migrations/meta/_journal.json \
    worker/dist/index.js candidate/index.html console/index.html; do
    printf 'x\n' >"$dir/$f"
  done
}

pass() { echo "PASS: $*"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
expect_fail() {
  local desc=$1; shift
  if "$@" >/dev/null 2>&1; then fail "$desc (unexpected success)"; else pass "$desc"; fi
}

for sha in "$A" "$B" "$C"; do
  make_release "$sha"
  ln -s dist "$tmp/build/$sha/api/internal"
  tar -C "$tmp/build/$sha" -cf "$tmp/artifact.tar" .
  digest=$(sha256sum <"$tmp/artifact.tar")
  promote=("$repo/deploy/native/release.sh" promote "$sha" "${digest%% *}")
  expect_fail 'reject mismatched archive digest' "${promote[@]}" </dev/null
  if [[ $sha == "$A" ]]; then
    ln -s "$tmp" "$tmp/build/$sha/api/external"
    tar -C "$tmp/build/$sha" -cf "$tmp/unsafe.tar" .
    unsafe=$(sha256sum <"$tmp/unsafe.tar")
    expect_fail 'reject escaping dependency link' "$repo/deploy/native/release.sh" promote "$sha" "${unsafe%% *}" <"$tmp/unsafe.tar"
  fi
  "${promote[@]}" <"$tmp/artifact.tar" >/dev/null
  expect_fail 'reject replacement of promoted release' "${promote[@]}" <"$tmp/artifact.tar"
done
for url in "${DATABASE_DIRECT_URL%\?*}" "${DATABASE_DIRECT_URL%verify-full}require" "$DATABASE_DIRECT_URL&sslmode=disable"; do
  DATABASE_DIRECT_URL=$url expect_fail 'reject unsafe migration TLS' "$repo/deploy/native/migrate.sh" "$A"
done
NODE_TLS_REJECT_UNAUTHORIZED=0 expect_fail 'reject disabled verification' "$repo/deploy/native/migrate.sh" "$A"
REPLICA_DATABASE_URL=$DATABASE_DIRECT_URL expect_fail 'reject replica override' "$repo/deploy/native/migrate.sh" "$A"
[[ ! -e $stub/node.log && ! -e $DIU_MARKERS/$A.migrated ]] || fail 'unsafe migration ran'
chmod u+w "$root/releases/$A/api/dist/migrate.ts"
expect_fail 'reject writable migration' "$repo/deploy/native/migrate.sh" "$A"
chmod a-w "$root/releases/$A/api/dist/migrate.ts"
ln -s "$root/releases" "$tmp/link"
RELEASE_ROOT=$tmp/link expect_fail 'reject symlinked root' "$repo/deploy/native/migrate.sh" "$A"

# Migration applies once, creates a bound marker, and does not re-run.
NODE_OPTIONS=unexpected DATABASE_URL=unexpected "$repo/deploy/native/migrate.sh" "$A" >/dev/null
marker=$DIU_MARKERS/$A.migrated
[[ -f $marker && $(stat -c %a "$marker") == 600 && $(cat "$marker") == "$A" ]] || fail 'marker content/mode'
grep -q "migrate cwd=$root/releases/$A/api migrations=$root/releases/$A/api/migrations" \
  "$stub/node.log" || fail 'migration invocation'
[[ $(wc -l <"$stub/node.log") == 1 ]] || fail 'migration ran more than once'
"$repo/deploy/native/migrate.sh" "$A" >/dev/null
[[ $(wc -l <"$stub/node.log") == 1 ]] || fail 'migration reran despite marker'
pass 'migration runs once and binds marker'

# Tampered marker and failed migration do not succeed.
printf 'wrong\n' >"$marker"
expect_fail 'reject tampered marker' "$repo/deploy/native/migrate.sh" "$A"
expect_fail 'activation rejects tampered marker' "$repo/deploy/native/activate.sh" "$A"
rm -f "$marker"
touch "$stub/fail"
expect_fail 'failed migration leaves no marker' "$repo/deploy/native/migrate.sh" "$A"
rm "$stub/fail"
[[ ! -e $marker ]] || fail 'marker created after failed migration'
"$repo/deploy/native/migrate.sh" "$A" >/dev/null

# Activation requires migration marker, rejects unsafe runtime env, and rejects escaping symlink.
expect_fail 'reject unmigrated release' "$repo/deploy/native/activate.sh" "$B"
chmod 644 "$root/runtime.env"
expect_fail 'reject mode-644 runtime env' "$repo/deploy/native/activate.sh" "$A"
chmod 600 "$root/runtime.env"
ln -s /tmp "$root/current"
expect_fail 'reject escaping active symlink' "$repo/deploy/native/activate.sh" "$A"
rm -f "$root/current"

# Activate A and verify current/previous/readiness ordering.
"$repo/deploy/native/activate.sh" "$A" >/dev/null
[[ $(readlink "$root/current") == "$root/releases/$A" ]] || fail 'current link A'
[[ ! -e $root/previous && ! -L $root/previous ]] || fail 'previous should be absent'
[[ $(cat "$STUB_STATE/units/diu-api.service") == active ]] || fail 'api active'
[[ $(cat "$STUB_STATE/units/diu-worker.service") == active ]] || fail 'worker active'
pass 'first activation'

# Activate B, then roll back to A.
"$repo/deploy/native/migrate.sh" "$B" >/dev/null
"$repo/deploy/native/activate.sh" "$B" >/dev/null
[[ $(readlink "$root/current") == "$root/releases/$B" ]] || fail 'current link B'
[[ $(readlink "$root/previous") == "$root/releases/$A" ]] || fail 'previous link A'
"$repo/deploy/native/activate.sh" "$B" >/dev/null
[[ $(readlink "$root/previous") == "$root/releases/$A" ]] || fail 'reactivation lost rollback target'
pass 'reactivation preserves rollback target'
"$repo/deploy/native/rollback.sh" >/dev/null
[[ $(readlink "$root/current") == "$root/releases/$A" ]] || fail 'rollback current A'
pass 'activation and rollback'

# Failed API activation restores previous release.
"$repo/deploy/native/migrate.sh" "$C" >/dev/null
API_FAIL_SHA=$C expect_fail 'failed API readiness exits nonzero' "$repo/deploy/native/activate.sh" "$C"
[[ $(readlink "$root/current") == "$root/releases/$A" ]] || fail 'current restored A after API failure'
[[ $(cat "$STUB_STATE/units/diu-api.service") == active ]] || fail 'api restarted after restore'
[[ $(cat "$STUB_STATE/units/diu-worker.service") == active ]] || fail 'worker restarted after restore'
pass 'activation restores previous on API failure'

# Failed worker activation restores previous release.
WORKER_FAIL_SHA=$C expect_fail 'failed worker readiness exits nonzero' "$repo/deploy/native/activate.sh" "$C"
[[ $(readlink "$root/current") == "$root/releases/$A" ]] || fail 'current restored A after worker failure'
pass 'activation restores previous on worker failure'

# Failed rollback restores the previously active release.
printf '%s\n' "$C" >"$DIU_MARKERS/$C.migrated"
# Make previous point at C with a valid marker, current A.
ln -sfn "$root/releases/$C" "$root/previous"
WORKER_FAIL_SHA=$C expect_fail 'failed rollback exits nonzero' "$repo/deploy/native/rollback.sh"
[[ $(readlink "$root/current") == "$root/releases/$A" ]] || fail 'rollback failure restored A'
pass 'rollback restores previous active on failure'

# Deployment lock is exclusive.
(
  flock -n 9 || exit 1
  expect_fail 'lock blocks activation' "$repo/deploy/native/activate.sh" "$A"
) 9>"$DIU_LOCK_DIR/deploy.lock"

# Invalid readiness configuration must fail before stopping either service.
before=$(wc -l <"$STUB_STATE/systemctl.log")
cp "$root/runtime.env" "$root/good.env"
for setting in NODE_TLS_REJECT_UNAUTHORIZED=0 REPLICA_DATABASE_URL=unexpected DATABASE_URL=postgres://unsafe; do
  printf '%s\n' "$setting" >>"$root/runtime.env"
  expect_fail 'reject unsafe runtime database settings' "$repo/deploy/native/activate.sh" "$B"
  cp "$root/good.env" "$root/runtime.env"
done
printf 'VALKEY_URL=invalid\n' >>"$root/runtime.env"
expect_fail 'reject invalid heartbeat settings' "$repo/deploy/native/activate.sh" "$B"
[[ $(wc -l <"$STUB_STATE/systemctl.log") == "$before" ]] || fail 'invalid configuration stopped services'
mv "$root/good.env" "$root/runtime.env"

# Unsafe paths and symlinked release files are rejected.
chmod u+w "$root/releases/$A/candidate"
mv "$root/releases/$A/candidate/index.html" "$tmp/real-index"
ln -s "$tmp/real-index" "$root/releases/$A/candidate/index.html"
chmod a-w "$root/releases/$A/candidate"
expect_fail 'reject symlinked release file' "$repo/deploy/native/activate.sh" "$A"
chmod u+w "$root/releases/$A/candidate"
rm -f "$root/releases/$A/candidate/index.html"
printf 'x\n' >"$root/releases/$A/candidate/index.html"
expect_fail 'reject traversal sha' "$repo/deploy/native/activate.sh" '../../etc'
pass 'unsafe inputs rejected'

echo 'ALL DEPLOY SCRIPT TESTS PASSED'
