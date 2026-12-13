# Sourced by run_e2e_next.sh and check_ui.sh: boot Next.js (apps/web) on the
# local test Postgres (tracker_test) with a fake OpenAI and a fake scraper.
# Needs: pnpm db:up, apps/web/.env.contract. Sets BASE_URL; stops on EXIT.
# Caller sets: PYTHON (runs the fake scraper, as the app runs the real one),
# PORT (default 3200), E2E_OPENAI_PORT (default 3299).
# The fake OpenAI itself is started by Playwright's global setup
# (apps/web/e2e/support/fake-openai.ts), on E2E_OPENAI_PORT.
PORT="${PORT:-${E2E_PORT:-3200}}"
LOG="${TMPDIR:-/tmp}/tracker_next_e2e_${PORT}.log"
E2E_OPENAI_PORT="${E2E_OPENAI_PORT:-3299}"
TEST_DB="${E2E_PG_URL:-postgresql://tracker:tracker@127.0.0.1:54329/tracker_test}"
BASE_URL="http://127.0.0.1:$PORT"

# The server reads its DB from .env.contract; the tests read and seed TEST_DB.
# If the two differ, tests would assert against a DB the app never writes to.
CONTRACT_DB="$(set -a; . apps/web/.env.contract; printf '%s' "${DATABASE_URL:-}")"
if [[ "$CONTRACT_DB" != "$TEST_DB" ]]; then
  echo "apps/web/.env.contract DATABASE_URL ($CONTRACT_DB) must equal the e2e test DB ($TEST_DB)" >&2
  exit 1
fi

# Apply pending Prisma migrations so new tables (agent_push_runs, …) exist.
DATABASE_URL="$TEST_DB" DIRECT_DATABASE_URL="$TEST_DB" pnpm --silent db migrate:deploy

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
  export OPENAI_API_KEY=e2e-fake OPENAI_BASE_URL="http://127.0.0.1:$E2E_OPENAI_PORT/v1"
  export MATCH_PROFILE_PATH="$PWD/e2e/fakes/fake_cv.md"
  # Run AI talks to the fake OpenAI (no key, no cost). Fetch details runs a fake
  # scraper (e2e/fakes/fake_scrape_job_page.py): no Chrome, no website
  export FETCH_DETAILS_SCRAPER="$PWD/e2e/fakes/fake_scrape_job_page.py" PYTHON="$PYTHON"
  TZ=UTC NODE_ENV=development exec npx next dev --port "$PORT" >"$LOG" 2>&1
) &
SERVER=$!
trap 'kill $SERVER 2>/dev/null; pkill -f "next dev --port $PORT" 2>/dev/null || true' EXIT

for _ in $(seq 1 90); do
  curl -sf "$BASE_URL/health" >/dev/null && break
  sleep 1
done
curl -sf "$BASE_URL/health" >/dev/null || { echo "next dev did not start, see $LOG"; exit 1; }

export E2E_BASE_URL="$BASE_URL" E2E_PG_URL="$TEST_DB" E2E_OPENAI_PORT
