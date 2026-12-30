#!/usr/bin/env bash
# End-to-end API test against a REAL Postgres. Never point this at production data:
# it refuses to run unless SQL_DB_NAME ends in _test, and it wipes that database.
#   SQL_HOST=127.0.0.1 SQL_PORT=5433 SQL_USER=orion SQL_PASSWORD=x SQL_DB_NAME=orion_test bash tests/e2e/run.sh
#   TEST_DAYS=12 runs the same suite 12 days ahead (mid-month instead of month end, for example).
set -euo pipefail
: "${SQL_DB_NAME:?set SQL_DB_NAME}"
case "$SQL_DB_NAME" in *_test) ;; *) echo "Refusing: SQL_DB_NAME must end in _test"; exit 2;; esac
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'kill ${SERVER_PID:-0} 2>/dev/null || true; rm -rf "$WORK"' EXIT
(cd "$ROOT" && tar --exclude=./node_modules --exclude=./dist --exclude=./.git -cf - .) | (cd "$WORK" && tar -xf -)
ln -s "$ROOT/node_modules" "$WORK/node_modules"
cp "$ROOT/tests/e2e/firebase-admin-stub.ts" "$WORK/src/lib/firebase-admin.ts"
cd "$WORK"
export PGPASSWORD="${SQL_PASSWORD:-x}"
PSQL=(psql -h "$SQL_HOST" -p "${SQL_PORT:-5432}" -U "$SQL_USER" -d "$SQL_DB_NAME" -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;" >/dev/null 2>&1
npx drizzle-kit push --force >/dev/null
"${PSQL[@]}" -f db/hardening.sql >/dev/null 2>&1
export NODE_ENV=production SEED_DEMO_DATA=true SUPERADMIN_EMAIL=root@test.local \
  STAFF_HOSTS=staff.test PORT=3999 CLIENT_URL=https://client.test APP_ORIGINS=capacitor://localhost
if (echo > /dev/tcp/127.0.0.1/3999) 2>/dev/null; then echo "Port 3999 already in use"; exit 2; fi
node --import ./tests/e2e/shift-clock.mjs --import tsx server.ts >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
for i in $(seq 1 60); do curl -s localhost:3999/api/public/surface >/dev/null 2>&1 && break; sleep 1; done
node --import ./tests/e2e/shift-clock.mjs --import tsx tests/e2e/api.e2e.ts || { echo "---- server log ----"; tail -40 "$WORK/server.log"; exit 1; }
