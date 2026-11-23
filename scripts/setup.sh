#!/usr/bin/env bash
# One-command local setup for a fresh machine (Linux / macOS / WSL2).
#
#   ./scripts/setup.sh            prerequisites → .env → pnpm install → infra containers → migrate + seed
#   ./scripts/setup.sh --e2e      … plus the Playwright browser (for `pnpm test:e2e`)
#   ./scripts/setup.sh --no-infra skip Docker (install + .env only)
#
# Safe to re-run: it never overwrites an existing .env (only fixes mismatched local dev passwords), and migrate/seed
# are idempotent.
set -euo pipefail
cd "$(dirname "$0")/.."

E2E=0
INFRA=1
for a in "$@"; do
  case "$a" in
    --e2e) E2E=1 ;;
    --no-infra) INFRA=0 ;;
    -h | --help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

step "Checking prerequisites"
command -v node >/dev/null || die "Node.js >= 24 is required (https://nodejs.org, or fnm/nvm/volta)"
NODE_MAJOR=$(node -p 'process.versions.node.split(".")[0]')
[ "$NODE_MAJOR" -ge 24 ] || die "Node.js >= 24 is required (found $(node -v))"
PNPM_WANT=$(node -p 'require("./package.json").packageManager.split("@")[1]')
if ! command -v pnpm >/dev/null || [ "$(pnpm -v 2>/dev/null)" != "$PNPM_WANT" ]; then
  echo "Activating pnpm@$PNPM_WANT via corepack…"
  if command -v corepack >/dev/null; then
    corepack enable && corepack prepare "pnpm@$PNPM_WANT" --activate
  else
    die "pnpm $PNPM_WANT is required: npm i -g pnpm@$PNPM_WANT (or install corepack)"
  fi
fi
echo "node $(node -v) · pnpm $(pnpm -v)"
if [ "$INFRA" = 1 ]; then
  command -v docker >/dev/null || die "Docker is required for the local infra (or re-run with --no-infra)"
  docker compose version >/dev/null 2>&1 || die "Docker Compose v2 is required (\`docker compose\`, not docker-compose)"
  docker info >/dev/null 2>&1 || die "The Docker daemon isn't running (or your user can't reach it)"
  echo "$(docker compose version)"
fi

step "Preparing .env"
node scripts/env.mjs init
node scripts/env.mjs fix || die "fix the .env problems above, then re-run"

# Supabase is the only database (§8.6) — there is no local Postgres to fall back on, so grab the URLs before the
# migrate step below, which would otherwise fail with an empty DATABASE_URL.
if ! grep -qE '^DATABASE_URL=postgres://' .env; then
  die "set DATABASE_URL and DATABASE_DIRECT_URL to your Supabase project in .env (see docs/runbooks/supabase.md), then re-run"
fi

step "Installing dependencies"
pnpm install --frozen-lockfile

if [ "$E2E" = 1 ]; then
  step "Installing the Playwright browser"
  pnpm --filter @diu/e2e exec playwright install chromium ||
    die "Playwright install failed. On a fresh Linux box run once: sudo pnpm --filter @diu/e2e exec playwright install-deps chromium"
fi

if [ "$INFRA" = 1 ]; then
  step "Starting infra (Valkey + Mailpit + S3 — the database is Supabase)"
  docker compose --profile infra up -d --wait
  step "Migrating + seeding Supabase"
  pnpm db:migrate
  pnpm db:seed
fi

step "Verifying"
pnpm typecheck >/dev/null && echo "typecheck ok"

cat <<'EOF'

Done. Next:
  pnpm --filter @diu/api cli create-admin   # first console account (TOTP enrolment on first sign-in)
  pnpm dev                                  # api :3000 · worker · candidate :5173 · console :5174 · Mailpit :8025
  pnpm test && pnpm test:integration        # unit + integration (Testcontainers needs Docker)
  pnpm test:e2e                             # needs ./scripts/setup.sh --e2e once, and `pnpm dev` running
EOF
