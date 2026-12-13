#!/usr/bin/env bash
# Browser e2e suite (Playwright, apps/web/e2e/tests) against the Next.js app on
# the local test Postgres (tracker_test). Every test re-seeds that database.
#   ./scripts/run_e2e_next.sh                     every test
#   ./scripts/run_e2e_next.sh tracker-card        one spec file (any part of its path)
#   ./scripts/run_e2e_next.sh -g "Run AI"         tests whose title matches
#   ./scripts/run_e2e_next.sh --headed --debug    any other `playwright test` flag
# A failing test keeps a trace: pnpm --filter @tracker/web exec playwright show-trace <file>
# Needs: pnpm db:up, apps/web/.env.contract, and Python for the fake scraper.
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON="${PYTHON:-/opt/miniconda3/bin/python3}"
. scripts/lib/next_test_server.sh

cd apps/web
pnpm exec playwright test --project=e2e "$@"
