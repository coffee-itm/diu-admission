#!/usr/bin/env bash
# Removes everything that is generated and machine-specific, so the folder can be copied/moved to another machine.
# Keeps source, docs, lockfile and .env. Re-create the rest with ./scripts/setup.sh.
#
#   ./scripts/clean.sh           node_modules, build output, caches, test reports
#   ./scripts/clean.sh --docker  … and stop/remove this project's containers + volumes (deletes local DB/S3 data)
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "${1:-}" = "--docker" ] && command -v docker >/dev/null; then
  docker compose --profile '*' down -v --remove-orphans || true
fi

find . \( -name node_modules -o -name dist -o -name .turbo -o -name coverage -o -name playwright-report -o -name test-results \) \
  -prune -not -path './.git/*' -exec rm -rf {} +
find . -name '*.tsbuildinfo' -not -path './.git/*' -delete
rm -rf e2e/.auth load/tokens.json
echo "Clean. Size now: $(du -sh . | cut -f1)"
