# Sourced by run_e2e_next.sh and check_ui.sh: boot Next.js (apps/web) on the
# local test Postgres (tracker_test) with a fake OpenAI and a fake scraper.
# Needs: pnpm db:up, apps/web/.env.contract. Sets BASE_URL; stops on EXIT.
# Caller sets: PYTHON, PORT (default 3200).
PORT="${PORT:-${E2E_PORT:-3200}}"
LOG="${TMPDIR:-/tmp}/tracker_next_e2e_${PORT}.log"
OPENAI_PORT="${E2E_OPENAI_PORT:-3299}"
TEST_DB="${E2E_PG_URL:-postgresql://tracker:tracker@127.0.0.1:54329/tracker_test}"
BASE_URL="http://127.0.0.1:$PORT"

# Apply pending Prisma migrations so new tables (agent_push_runs, …) exist.
DATABASE_URL="$TEST_DB" DIRECT_DATABASE_URL="$TEST_DB" pnpm --silent db migrate:deploy

# Run AI talks to a local fake OpenAI (tests/e2e/fake_openai.py): no key, no cost
"$PYTHON" tests/e2e/fake_openai.py "$OPENAI_PORT" &
FAKE_OPENAI=$!
disown "$FAKE_OPENAI"

(
  cd apps/web
  set -a; . ./.env.contract; set +a
  # next dev (15.5.29+) expands $ in an already-set variable only when one of
  # its env files also defines it (a local .env.local does; CI has none).
  # Then the bcrypt hash ($2b$12$...) would be cut short: escape it, but only then.
  if grep -qs '^TRACKER_PASSWORD_HASH=' .env .env.local .env.development .env.development.local; then
    case "${TRACKER_PASSWORD_HASH:-}" in *\\*) ;; *) export TRACKER_PASSWORD_HASH="${TRACKER_PASSWORD_HASH//\$/\\\$}" ;; esac
  fi
  node scripts/copy-legacy-static.mjs >/dev/null
  # Tests log in and click around: real wall clock, not the pinned one
  unset TRACKER_ALLOW_FIXED_NOW TRACKER_FIXED_NOW
  export OPENAI_API_KEY=e2e-fake OPENAI_BASE_URL="http://127.0.0.1:$OPENAI_PORT/v1"
  export MATCH_PROFILE_PATH="$PWD/../../tests/e2e/fake_cv.md"
  # Fetch details runs a fake scraper (tests/e2e/fake_scrape_job_page.py): no Chrome, no website
  export FETCH_DETAILS_SCRAPER="$PWD/../../tests/e2e/fake_scrape_job_page.py" PYTHON="$PYTHON"
  TZ=UTC NODE_ENV=development exec npx next dev --port "$PORT" >"$LOG" 2>&1
) &
SERVER=$!
trap 'kill $SERVER $FAKE_OPENAI 2>/dev/null; pkill -f "next dev --port $PORT" 2>/dev/null || true' EXIT

for _ in $(seq 1 90); do
  curl -sf "$BASE_URL/health" >/dev/null && break
  sleep 1
done
curl -sf "$BASE_URL/health" >/dev/null || { echo "next dev did not start, see $LOG"; exit 1; }

export E2E_STORE=pg_store:PostgresStore E2E_BASE_URL="$BASE_URL" E2E_FAKE_OPENAI=1 E2E_FAKE_SCRAPER=1
