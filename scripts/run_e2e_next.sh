#!/usr/bin/env bash
# Browser e2e suite against the Next.js app (apps/web) on the local test
# Postgres (tracker_test), with the Postgres store (tests/e2e/pg_store.py).
#   ./scripts/run_e2e_next.sh                 every test
#   ./scripts/run_e2e_next.sh -k TrackerFetch unittest -k patterns (page / feature)
#   ./scripts/run_e2e_next.sh test_timeouts_e2e   one file
# Needs: pnpm db:up, apps/web/.env.contract, pip install -r requirements-dev.txt
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON="${PYTHON:-/opt/miniconda3/bin/python3}"
. scripts/lib/next_test_server.sh

cd tests/e2e
# Files are split by page (test_*_e2e.py). Pass -k TrackerFetch / Unmatched / … to
# run one area; a test_*.py module name runs that file only.
if [[ "${1:-}" == test_* ]]; then
  "$PYTHON" -m unittest "$@"
else
  "$PYTHON" -m unittest discover -s . -p 'test_*e2e.py' "$@"
fi
