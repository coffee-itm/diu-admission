#!/usr/bin/env bash
# Isolated failover drill (R-049): throwaway primary + replica containers (ports 55432/55433), the real API on :3901,
# kill the primary, promote.sh, switch, then prove writes + guards on the new primary. Dev machines only.
set -euo pipefail
cd "$(dirname "$0")/../.."
SP=$(mktemp -d)
# No local psql? Use the backup image's psql 17 (docker build -t diu/backup:dev -f infra/docker/backup.Dockerfile .).
if ! command -v psql >/dev/null; then
  mkdir -p "$SP/bin"; printf '#!/usr/bin/env bash\nexec docker run --rm -i --network host diu/backup:dev psql "$@"\n' > "$SP/bin/psql"
  chmod +x "$SP/bin/psql"; export PATH="$SP/bin:$PATH"
fi
VK=$(grep ^VALKEY_URL= .env | cut -d= -f2-)
P=postgres://postgres:drill@localhost:55432/diu; R=postgres://postgres:drill@localhost:55433/diu
docker rm -f drill-primary drill-replica >/dev/null 2>&1 || true
docker network create diu-drill >/dev/null 2>&1 || true
docker run -d --name drill-primary --network diu-drill -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=diu pgvector/pgvector:pg17 postgres -c wal_level=logical >/dev/null
docker run -d --name drill-replica --network diu-drill -p 127.0.0.1:55433:5432 -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=diu pgvector/pgvector:pg17 >/dev/null
for c in drill-primary drill-replica; do until docker exec $c pg_isready -U postgres -d diu -q 2>/dev/null; do sleep 1; done; done; sleep 2
export DATABASE_URL=$P DATABASE_DIRECT_URL=$P REPLICA_DATABASE_URL= VALKEY_URL="$VK/7"
echo "== primary: migrate, seed, admin, 2,000 finished candidates"
pnpm -s --filter @diu/db migrate >/dev/null
pnpm -s --filter @diu/api cli seed >/dev/null 2>&1
pnpm -s --filter @diu/api cli create-admin --email drill.admin@load.test --name Drill --password 'correct-Horse-battery-staple-91' 2>&1 | grep -v Deprecation | tail -1
pnpm -s --filter @diu/api cli analytics-bench --n 2000 --runs 2 2>&1 | grep -E "seeded|worst"
echo "== replica: subscribe"
PRIMARY_URL=$P REPLICA_URL=$R SOURCE_DSN="host=drill-primary dbname=diu user=postgres password=drill" infra/replica/setup.sh 2>&1 | grep -E "^[0-9]/4|Subscribed"
for _ in $(seq 1 60); do [ "$(psql -tA "$R" -c 'select count(*) from app.session_answers')" = "$(psql -tA "$P" -c 'select count(*) from app.session_answers')" ] && break; sleep 1; done
PRIMARY_URL=$P REPLICA_URL=$R infra/replica/failover-drill.sh | grep marker
echo "== API on primary"
( cd apps/api && PORT=3901 exec node --import tsx --env-file-if-exists=../../.env src/server.ts ) > $SP/drill-api1.log 2>&1 & API=$!
until curl -fs localhost:3901/v1/ready >/dev/null 2>&1; do sleep 0.5; done; echo "ready on primary"
counts() { psql -tA "$1" -c "select (select count(*) from app.users)||' users, '||(select count(*) from app.results)||' results, '||(select count(*) from app.session_answers)||' answers, '||(select count(*) from app.audit_logs)||' audit'"; }
echo "primary: $(counts $P)"; echo "replica: $(counts $R)"
echo "== FAILURE: primary stopped"
T0=$(date +%s.%N)
docker stop drill-primary >/dev/null; kill $API; wait $API 2>/dev/null || true
REPLICA_URL=$R infra/replica/promote.sh
export DATABASE_URL=$R DATABASE_DIRECT_URL=$R
( cd apps/api && PORT=3901 exec node --import tsx --env-file-if-exists=../../.env src/server.ts ) > $SP/drill-api2.log 2>&1 & API=$!
until curl -fs localhost:3901/v1/ready >/dev/null 2>&1; do sleep 0.5; done
T1=$(date +%s.%N)
echo "== API ready on the replica after $(echo "$T1 - $T0" | bc) s (scripted switch, excl. human decision time)"
echo "== writes on the new primary"
pnpm -s --filter @diu/api cli create-admin --email drill.admin2@load.test --name Drill2 --password 'correct-Horse-battery-staple-91' 2>&1 | grep -v -i deprecation | tail -1
pnpm -s --filter @diu/api cli audit-verify 2>&1 | grep -v -i deprecation | tail -2
psql -tA "$R" -c "update app.audit_logs set action = 'x' where id = 1" 2>&1 | tail -1 || true
echo "public read on the new primary: $(curl -s localhost:3901/v1/programs/public | head -c 100)"
echo "new primary: $(counts $R)"
kill $API; wait $API 2>/dev/null || true
docker rm -f drill-primary drill-replica >/dev/null; docker network rm diu-drill >/dev/null
echo "== drill complete"
