#!/usr/bin/env bash
# Merge the current feature branch into main only after its CI run is green.
#   ./scripts/merge_when_green.sh            push, wait for "Tests", merge, push main
# Leaves the checkout on main, in sync with origin/main.
set -euo pipefail
cd "$(dirname "$0")/.."

branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" != "main" ] || { echo "Run this from the feature branch, not main."; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "Working tree is not clean: commit first."; exit 1; }

git push -u origin "$branch"
sha=$(git rev-parse HEAD)

echo "Waiting for the Tests run on $branch ($sha)…"
run_id=""
for _ in $(seq 1 30); do
  run_id=$(gh run list --workflow tests.yml --commit "$sha" --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
  [ -n "$run_id" ] && break
  sleep 5
done
[ -n "$run_id" ] || { echo "No Tests run found for $sha."; exit 1; }

if ! gh run watch "$run_id" --exit-status --interval 20; then
  echo "CI failed: not merging. Logs: gh run view $run_id --log-failed"
  exit 1
fi

git checkout main
git pull --ff-only origin main
git merge --no-ff "$branch" -m "Merge branch '$branch'"
git push origin main
echo "Merged $branch into main; now on main."
