#!/usr/bin/env bash
# Demo stack supervisor: `pnpm dev` equivalent on Node 24, with the vite
# host-check relaxed for the Cloudflare domains. Managed by diu-demo.service.
set -u
cd "$(dirname "$0")/.."
export PATH=/home/aios/.local/share/nvm/v24.22.3/bin:/home/aios/.local/share/pnpm/bin:$PATH
export API_PROXY=http://localhost:3100
export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=.aimos.kdns.fr

cleanup() { kill 0 2>/dev/null; }
trap cleanup EXIT INT TERM

pnpm --filter @diu/api dev &        A=$!
pnpm --filter @diu/worker dev &     W=$!
(cd client/candidate && ./node_modules/.bin/vite --port 5173 --strictPort --host 127.0.0.1) & C=$!
(cd client/console   && ./node_modules/.bin/vite --port 5174 --strictPort --host 127.0.0.1) & K=$!
wait -n $A $W $C $K
