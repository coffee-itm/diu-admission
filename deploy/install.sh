#!/usr/bin/env bash
# Re-link this project's nginx vhost and make sure the stack is up. Idempotent: safe to re-run after an image update
# (which wipes /etc) or a reboot.
#
#   ./deploy/install.sh
#
# Per the VM conventions the vhost lives in deploy/ and is SYMLINKED into /etc/nginx/conf.d/ — a file written
# straight into /etc is not recognised as belonging to the project and is not re-created after an image update.
set -euo pipefail
cd "$(dirname "$0")/.."

VHOST=/etc/nginx/conf.d/diu-admission.conf
step() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

step "Linking the nginx vhost"
sudo ln -sfn "$PWD/deploy/diu-admission.conf" "$VHOST"
sudo nginx -t
sudo systemctl reload nginx

step "Starting the stack (Docker: api, worker, valkey, caddy, backup)"
docker compose --profile prod up -d

step "Waiting for the API"
for i in $(seq 1 30); do
  curl -sf -o /dev/null -H 'Host: diu-admission.vm.internal' http://127.0.0.1/v1/ready && break
  [ "$i" = 30 ] && { echo "API not ready after 60s" >&2; exit 1; }
  sleep 2
done

step "Verifying"
curl -s -H 'Host: diu-admission.vm.internal' http://127.0.0.1/v1/ready; echo
echo "Public: https://diu-admission.abacusai.cloud/v1/health"
