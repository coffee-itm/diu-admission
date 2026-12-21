#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
sha=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa
release=$work/$sha
mkdir -p "$release"/{candidate,console}/assets
echo "$sha" >"$release/REVISION"
export API_ORIGIN=https://api.staging.example.edu S3_PUBLIC_ENDPOINT=https://objects.example.edu
export PAGES_CANDIDATE=diu-staging-candidate PAGES_CONSOLE=diu-staging-console
export PAGES_BRANCH=main PAGES_ENVIRONMENT=staging
export CLOUDFLARE_ACCOUNT_ID=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa CLOUDFLARE_API_TOKEN=fixture
export PATH="$work:$PATH"
cat >"$work/wrangler" <<'EOF'
#!/bin/bash
if [[ $1 == --version ]]; then echo 4.176.0; exit; fi
echo "$*" >>"$(dirname "$0")/uploads"
EOF
chmod +x "$work/wrangler"
for app in candidate console; do
  for file in index.html 404.html _redirects assets/bundle.js; do echo fixture >"$release/$app/$file"; done
  echo "  Content-Security-Policy: connect-src 'self' $API_ORIGIN wss://api.staging.example.edu $S3_PUBLIC_ENDPOINT;" >"$release/$app/_headers"
  echo "$API_ORIGIN/v1" >"$release/$app/assets/bundle.js"
done
echo fixture >"$release/candidate/sw.js"
echo fixture >"$release/candidate/app.html"
run() { bash deploy/native/publish-pages.sh "$release" "$@"; }
reject() { if run "$@" >/dev/null 2>&1; then echo 'Expected rejection'; exit 1; fi; }
run
[[ ! -e $work/uploads ]]
PAGES_CONSOLE=$PAGES_CANDIDATE reject
API_ORIGIN=https://api.example.edu reject
reject publish production "$sha"
reject publish staging bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb
touch "$release/console/.env"
reject publish staging "$sha"
rm "$release/console/.env"
ln -s /etc "$release/console/outside"
reject publish staging "$sha"
rm "$release/console/outside"
[[ ! -e $work/uploads ]]
run publish staging "$sha"
[[ $(wc -l <"$work/uploads") == 2 ]]
for app in candidate console; do
  grep -F "pages deploy $release/$app --project-name diu-staging-$app --branch main --commit-hash $sha" "$work/uploads"
done
export S3_PUBLIC_ENDPOINT=https://fixture.storage.supabase.co/storage/v1/s3
generator=$PWD/deploy/native/pages.mjs
for app in candidate console; do
  mkdir -p "$work/client/$app"
  ln -s "$release/$app" "$work/client/$app/dist"
done
(
  cd "$work"
  VITE_API_BASE="$API_ORIGIN/v1" VITE_WS_BASE="$API_ORIGIN/v1" CONSOLE_BASE=/ node "$generator"
)
run
for app in candidate console; do
  grep -Fq 'https://fixture.storage.supabase.co;' "$release/$app/_headers"
  if grep -Fq '/storage/v1/s3' "$release/$app/_headers"; then exit 1; fi
done
S3_PUBLIC_ENDPOINT=https://other.storage.supabase.co/storage/v1/s3 reject
S3_PUBLIC_ENDPOINT=https://fixture.storage.supabase.co/storage/v1/s3?token=invalid reject
echo 'Pages offline tests passed'
