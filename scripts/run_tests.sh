#!/usr/bin/env bash
# Run the tests that belong to one area of the Next.js app (unit + e2e).
#
# Suites follow the pages / features. Python unit tests are only in
# `scrape` (the LinkedIn / Indeed browser scrapers).
#
#   ./scripts/run_tests.sh                 list suites
#   ./scripts/run_tests.sh tracker         Jobs list, cards, timeline, filters, Overview
#   ./scripts/run_tests.sh fetch           Fetch details / batch / Run AI
#   ./scripts/run_tests.sh log-job         Log Job page + agent push
#   ./scripts/run_tests.sh unmatched
#   ./scripts/run_tests.sh timeouts
#   ./scripts/run_tests.sh matching        AI matcher (packages/matching + Run AI e2e)
#   ./scripts/run_tests.sh scrape          Sources + Python page scrapers
#   ./scripts/run_tests.sh ui              Display helpers + every page loads
#   ./scripts/run_tests.sh unit            Every Vitest suite (no e2e)
#   ./scripts/run_tests.sh e2e             Every browser e2e test (Next.js)
#
# Extra args after the suite go to that runner (e.g. ./scripts/run_tests.sh fetch -v).
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON="${PYTHON:-/opt/miniconda3/bin/python3}"

usage() {
  cat <<'EOF'
Suites — change one area, run that suite (Vitest unit + the matching e2e):

  login        Login / logout
  tracker      Tracker Jobs: list, chips, search, filters, cards, timeline, Overview / Stacks
  fetch        Fetch details, Run AI, batch select / delete
  unmatched    Unmatched page
  timeouts     Timeouts page
  log-job      Log Job page + POST /api/agent/jobs
  matching     AI matcher, JD quality, Run AI
  scrape       API / ATS sources (packages/pipeline) + Python page scrapers
  ui           Display helpers + every page loads
  unit         All Vitest packages + apps/web (no e2e)
  e2e          All browser e2e tests against Next.js (./scripts/run_e2e_next.sh)

E2E files (Playwright, apps/web/e2e/tests/*.spec.ts), grouped by page:

  Login              login.spec.ts
  Tracker list       tracker-list.spec.ts
  Tracker cards      tracker-card.spec.ts
  Tracker Overview   tracker-overview.spec.ts
  Fetch / Run AI     tracker-fetch.spec.ts
  Unmatched          unmatched.spec.ts
  Timeouts           timeouts.spec.ts
  Log Job            log-job.spec.ts
  Pages load         pages.spec.ts

Vitest (Next.js + packages), grouped by feature:

  tracker      apps/web test/filters, tracker-jobs, format, overview-layout, timeline
               + @tracker/core
  fetch        apps/web test/fetch-details, fetch-targets, batch-progress
  matching     @tracker/matching
  scrape       @tracker/pipeline  (+ Python page scrapers only)
  ui           apps/web test/format, overview-layout

Extra args go to `playwright test` (-g "<title regex>", --headed, --debug, …).

Examples:
  ./scripts/run_tests.sh fetch
  ./scripts/run_tests.sh tracker -g chip
  ./scripts/run_tests.sh e2e unmatched
EOF
}

py_scrape() {
  echo "== python scrapers: $* =="
  (cd python/tests && "$PYTHON" -m unittest "$@")
}

vitest_pkg() {
  echo "== vitest: $* =="
  pnpm --filter "$1" test
}

vitest_web() {
  echo "== vitest @tracker/web: $* =="
  pnpm --filter @tracker/web test -- "$@"
}

e2e() {
  echo "== e2e: $* =="
  PYTHON="$PYTHON" ./scripts/run_e2e_next.sh "$@"
}

SUITE="${1:-}"
if [[ -z "$SUITE" || "$SUITE" == "-h" || "$SUITE" == "--help" ]]; then
  usage
  exit 0
fi
shift || true

case "$SUITE" in
  login)
    e2e login.spec "$@"
    ;;
  tracker)
    vitest_pkg @tracker/core
    vitest_web test/filters.test.ts test/tracker-jobs.test.ts test/format.test.ts \
      test/overview-layout.test.ts test/timeline.test.ts
    e2e tracker-list.spec tracker-card.spec tracker-overview.spec "$@"
    ;;
  fetch)
    vitest_web test/fetch-details.test.ts test/fetch-targets.test.ts test/batch-progress.test.ts
    e2e tracker-fetch.spec "$@"
    ;;
  unmatched)
    e2e unmatched.spec "$@"
    ;;
  timeouts)
    e2e timeouts.spec "$@"
    ;;
  log-job)
    e2e log-job.spec "$@"
    ;;
  matching)
    vitest_pkg @tracker/matching
    e2e tracker-fetch.spec -g "Run AI" "$@"
    ;;
  scrape)
    vitest_pkg @tracker/pipeline
    py_scrape \
      test_scrape_job_page_cli test_job_page_generic test_content_wait \
      test_title_gate test_manual_linkedin_scrape test_job_description_quality \
      test_tg_single_lane
    ;;
  ui)
    vitest_web test/format.test.ts test/overview-layout.test.ts
    e2e pages.spec login.spec "$@"
    ;;
  unit)
    echo "== vitest: packages + apps/web =="
    pnpm --filter @tracker/core test
    pnpm --filter @tracker/db test
    pnpm --filter @tracker/matching test
    pnpm --filter @tracker/pipeline test
    pnpm --filter @tracker/web test
    ;;
  e2e)
    e2e "$@"
    ;;
  *)
    echo "Unknown suite: $SUITE" >&2
    usage >&2
    exit 1
    ;;
esac
