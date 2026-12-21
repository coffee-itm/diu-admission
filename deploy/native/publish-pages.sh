#!/bin/bash
# Run as the release operator against an already verified, read-only release.
set -euo pipefail
die() { echo "Pages: $*" >&2; exit 1; }
[[ $# == 1 || $# == 4 ]] || die 'usage: publish-pages.sh RELEASE_DIR [publish staging|production FULL_SHA]'
release=$(realpath -e -- "$1")
sha=${release##*/}
[[ $sha =~ ^[0-9a-f]{40}$ && -f $release/REVISION && ! -L $release/REVISION &&
   $(<"$release/REVISION") == "$sha" ]] || die 'Revision mismatch'
case ${PAGES_ENVIRONMENT:-} in staging|production) ;; *) die 'Set PAGES_ENVIRONMENT to staging or production' ;; esac
[[ ${PAGES_BRANCH:-} =~ ^[A-Za-z0-9][A-Za-z0-9._/-]*$ ]] || die 'Set the configured Pages production branch'
projects=("${PAGES_CANDIDATE:?}" "${PAGES_CONSOLE:?}")
[[ ${projects[0]} != "${projects[1]}" ]] || die 'Use separate projects for the two portals'
for project in "${projects[@]}"; do
  [[ $project =~ ^[a-z0-9][a-z0-9-]{0,57}$ ]] || die 'Invalid Pages project name'
done
: "${S3_PUBLIC_ENDPOINT:?}"
storage_origin=${S3_PUBLIC_ENDPOINT%/storage/v1/s3}
for origin in "${API_ORIGIN:?}" "$storage_origin"; do
  [[ $origin =~ ^https://[a-z0-9.-]+\.[a-z]+$ && $origin != *.pages.dev ]] || die 'Expected a custom HTTPS origin'
done
apps=(candidate console)
for app in "${apps[@]}"; do
  dir=$release/$app
  [[ -d $dir && ! -L $dir ]] || die "Missing $app directory"
  unsafe=$(find "$dir" \( ! -type d ! -type f -o -name '.*' -o -name '_worker.js' -o -name '*.pem' -o -name '*.key' \) -print -quit)
  [[ ! $unsafe ]] || die "Unexpected file in $app build"
  for file in index.html 404.html _headers _redirects; do
    [[ -f $dir/$file && -s $dir/$file ]] || die "Missing $app/$file"
  done
  for origin in "$API_ORIGIN" "${API_ORIGIN/https:/wss:}" "$storage_origin"; do
    grep -Fq " $origin " "$dir/_headers" || grep -Fq " $origin;" "$dir/_headers" || die "Wrong $app CSP origin"
  done
  grep -Fq "$API_ORIGIN/v1" "$dir"/assets/*.js || die "Wrong $app API base"
done
[[ -s $release/candidate/sw.js && -s $release/candidate/app.html ]] || die 'Missing candidate offline shell'
echo "Checked $sha for $PAGES_ENVIRONMENT: ${projects[*]} ($PAGES_BRANCH)"
if (( $# == 1 )); then echo 'Offline check only; nothing published'; exit 0; fi
[[ $2 == publish && $3 == "$PAGES_ENVIRONMENT" && $4 == "$sha" ]] || die 'Confirm environment and revision'
[[ ${CLOUDFLARE_ACCOUNT_ID:-} =~ ^[0-9a-f]{32}$ && -n ${CLOUDFLARE_API_TOKEN:-} ]] || die 'Missing Cloudflare credentials'
# Isolate Wrangler from repository functions, dotenv files and deployment configuration.
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
cd "$work"
export WRANGLER_SEND_METRICS=false
[[ $(wrangler --version) == 4.176.0 ]] || die 'Install Wrangler 4.176.0 on the release runner'
for i in "${!apps[@]}"; do
  echo "Publishing ${apps[i]} to ${projects[i]}"
  if ! wrangler pages deploy "$release/${apps[i]}" --project-name "${projects[i]}" --branch "$PAGES_BRANCH" --commit-hash "$sha"; then
    die 'Upload failed; check both Pages deployment histories and restore previous deployments before resuming traffic'
  fi
done
