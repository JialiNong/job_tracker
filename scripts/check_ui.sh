#!/usr/bin/env bash
# UI layout contract check against the Next.js app (phone + desktop):
# Filters sheet, select-closes / custom-date in panel, details drawer and mask,
# phone select sizing, batch bar, timeline modal. Screenshots for a human look.
# Boots Next.js on the throwaway tracker_test Postgres; never the real DB.
# Needs: pnpm db:up, apps/web/.env.contract.
set -euo pipefail
cd "$(dirname "$0")/.."
PYTHON="${PYTHON:-/opt/miniconda3/bin/python3}"
PORT="${UI_CHECK_PORT:-3201}"
E2E_OPENAI_PORT="${E2E_OPENAI_PORT:-3298}"
. scripts/lib/next_test_server.sh
"$PYTHON" tests/ui/check_tracker_chrome.py "$@"
