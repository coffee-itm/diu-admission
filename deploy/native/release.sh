#!/bin/bash
# Build in a clean checkout as an unprivileged release user. No database or tunnel access.
set -euo pipefail
if [[ ${1:-} == promote ]]; then
  export PATH=/usr/bin:/bin
  umask 077
  if (( EUID == 0 )); then
    [[ $0 == /usr/local/lib/diu-deploy/release.sh ]] || exit 1
  fi
  source "$(dirname "$0")/common.sh"
  sha=${2:-}
  digest=${3:-}
  valid_sha "$sha" && [[ $digest =~ ^[0-9a-f]{64}$ ]] || die 'usage: release.sh promote <sha> <sha256> < archive.tar'
  root=${DIU_ROOT:-/opt/diu}
  releases=${RELEASE_ROOT:-$root/releases}
  check_path_chain "$releases"
  [[ -d $releases ]] || die 'Install the release root first'
  lock_deploy "${DIU_LOCK_DIR:-/run/diu}"
  [[ ! -e $releases/$sha && ! -L $releases/$sha ]] || die 'Release already exists'
  work=$(mktemp -d "$releases/.promotion.XXXXXXXX")
  trap 'chmod -R u+w "$work"; rm -rf -- "$work"' EXIT
  cat >"$work/archive.tar"
  printf '%s  %s\n' "$digest" "$work/archive.tar" | sha256sum --check --status || die 'Archive digest mismatch'
  mkdir "$work/$sha"
  tar --extract --file="$work/archive.tar" --directory="$work/$sha" --no-same-owner --no-same-permissions
  chmod -R a+rX,a-w "$work/$sha"
  validate_release "$work" "$sha"
  # Unprivileged rehearsal needs write access to change the directory's '..' entry.
  if (( EUID != 0 )); then chmod u+w "$work/$sha"; fi
  mv -T "$work/$sha" "$releases/$sha"
  if (( EUID != 0 )); then chmod u-w "$releases/$sha"; fi
  echo "Promoted $sha"
  exit 0
fi
[[ $EUID != 0 && $# == 0 ]] || { echo 'Build as an unprivileged user' >&2; exit 1; }
cd "$(dirname "$0")/../.."
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 && $(pnpm -v) == 11.13.1 ]]
[[ -z $(git status --porcelain) ]] || { echo 'Build from a clean checkout'; exit 1; }
revision=$(git rev-parse HEAD)
staging=${DIU_STAGING_ROOT:-${RELEASE_ROOT:?Set a private staging directory outside the checkout}}
out=$staging/$revision
[[ $out == /* && $out != "$PWD/"* && ! -e $out && ! -L $out && ! -e $out.tar && ! -L $out.tar ]]
export VITE_API_BASE="${API_ORIGIN:?}/v1" VITE_WS_BASE="$API_ORIGIN/v1" CONSOLE_BASE=/
pnpm install --frozen-lockfile
pnpm build
node deploy/native/pages.mjs
mkdir -p "$out"
for app in api worker; do
  pnpm --filter "@diu/$app" deploy --prod --legacy "$out/$app"
  # pnpm's hoisted self-reference points back into the build checkout.
  # Keep actual workspace dependencies, including the worker's copy of @diu/api.
  self="$out/$app/node_modules/.pnpm/node_modules/@diu/$app"
  if [[ -L $self ]]; then unlink "$self"; fi
  mkdir -p "$out/$app/dist"
  cp -r "server/$app/dist/." "$out/$app/dist/"
done
# Node 24 runs this erasable TypeScript directly, without CLI runtime config or workspace loaders.
cp server/db/src/migrate.ts "$out/api/dist/migrate.ts"
cp -r server/db/migrations "$out/api/migrations"
cp -r client/candidate/dist "$out/candidate"
cp -r client/console/dist "$out/console"
cp -r infra/backup "$out/backup"
cd "$out"
# Exercise the compiled import graph outside the workspace without opening network connections.
for entry in api/dist/server.js worker/dist/index.js api/dist/cli.js; do
  if output=$(env -i PATH="$PATH" node "$entry" 2>&1) || [[ $output != *"Invalid environment:"* ]]; then
    echo "Unexpected startup: $entry: $output" >&2
    exit 1
  fi
done
test -s api/dist/render-worker.js
test -d api/node_modules/@fontsource/inter/files
test -s api/migrations/meta/_journal.json
if output=$(env -i PATH="$PATH" node api/dist/migrate.ts 2>&1) || [[ $output != 'DATABASE_DIRECT_URL or DATABASE_URL is required' ]]; then
  echo "Unexpected migration entrypoint: $output" >&2
  exit 1
fi
printf '%s\n' "$revision" > REVISION
tar --hard-dereference -cf "$out.tar" .
sha256sum "$out.tar"
