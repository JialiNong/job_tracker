# Migration safety net (phase 0)

The Tracker is being rewritten as Next.js + PostgreSQL. Before any of that
code exists, two suites pin down what the current app does, so the new one
can be checked against it instead of by eye.

## 1. API contract snapshots — `apps/web/contract/`

| File | What it is |
|---|---|
| `fixture.json` | Portable dataset (Mongo Extended JSON). Synthetic: no real companies, notes or answers. Frozen snapshot. |
| `cases.json` | Requests for every read endpoint plus the main writes (status, timeline, notes, description, highlights, Q&A, info, link, delete, Unmatched, Timeouts, Log Job, agent push). |
| `snapshots/` | The old Flask app's normalised JSON for each case. |
| `run_contract.py` | Runner. Talks HTTP only, so it can check any server. |

```bash
python3 apps/web/contract/run_contract.py --base-url http://127.0.0.1:3000 --seed-cmd "pnpm contract:seed"
python3 apps/web/contract/run_contract.py --base-url http://127.0.0.1:3000 --seed-cmd "pnpm contract:seed" -k jobs-   # only matching cases
python3 apps/web/contract/run_contract.py --base-url http://127.0.0.1:3000 --seed-cmd "pnpm contract:seed" --update   # rewrite snapshots after an intended change
```

How a run stays deterministic:

- **Pinned clock.** The server runs with `TRACKER_ALLOW_FIXED_NOW=1`,
  `TRACKER_FIXED_NOW=<fixture.now>` and `TZ=Europe/Berlin`. Every "now" in
  the web, core and services layers goes through `python/src/core/clock.py`. The
  pin is ignored unless the allow flag is set, so production cannot freeze.
- **Fresh data before every write.** After any non-GET case the database is
  reseeded from the fixture.
- **Normalised ids.** Fixture ids appear as `{matched_jobs:5}`; ids created
  during a case become `<new-id-1>`, `<new-id-2>` in order of appearance.
  Object keys are sorted.

What gets compared: snapshots keep the full Flask output, but a comparison
looks only at what the frontend can observe. Job objects are cut to the
fields the UI reads (`apps/web/contract/consumer_fields.json`, from a grep of
`static/js`), and a `null` value counts the same as a missing key (Flask
returns raw Mongo documents, where both mean "not set"). Internal fields
such as `run_id` or `dedup_key` are not part of the contract.

Against the Next.js app (`apps/web`, local Postgres `tracker_test`):

```bash
pnpm db:up
./scripts/run_contract_next.sh -k health,stats,jobs-,job-detail,job-description,write-status,write-timeline,write-notes,write-description,write-highlights,write-application-qa,write-applicant-position,write-info,write-replace-link,write-delete,write-batch-delete --exclude stats-
```

Status on 2026-11-19 (phase 2b): every Jobs-page case passes (41) except
`write-timeline-reject-after-round`, whose follow-up read of
`/api/stats/flow` belongs to the Overview tab (phase 3).

It starts `next dev` with `apps/web/.env.contract` (test credentials, the
pinned clock, `TZ=UTC` so dates cannot depend on the server's zone), seeds
`tracker_test` through `pnpm db contract:seed` before every write case, and
stops the server afterwards.

Pure rules (status from timeline, chips, filters, country, origin, missing
details, serialization) are also checked one level down:
`packages/core/test/fixtures/rule_cases.json` holds the frozen Python answers, and
`packages/core/test/parity.test.ts` must give the same.

The AI matcher has its own set: `packages/matching/test/fixtures/matching_cases.json`
(frozen Python answers recorded from synthetic inputs only: HTML to text, JD quality, the English-only gate
(Lingua on both sides), stack grounding, scoring, the stored analysis, and
whole `evaluate()` runs on recorded model answers, including the exact
requests sent to OpenAI. `packages/matching` replays them
(`test/parity.test.ts`, `test/flow.test.ts`).

What the new stack has to provide to run against these snapshots:

1. The same routes, request bodies and JSON shapes.
2. A seed command that loads `fixture.json` (path in `CONTRACT_FIXTURE`) into
   its database, keeping the fixture's 24-hex ids as primary keys.
3. The same login form (`POST /login`, fields `username`, `password`) and
   the two clock variables above.

## 2. Browser e2e — `apps/web/e2e/`

The Playwright suite (TypeScript since 2026-12) clicks through the real pages.
Seeding and checks go through `apps/web/e2e/support/store.ts` (Prisma on
`tracker_test`; the dataset in `seed-data.ts` is loaded through the same
transform as `contract:seed`). The Python suite it replaced lived in
`tests/e2e/` (`harness.py`, `pg_store.py`), deleted since.

Against the Next.js app:

```bash
pnpm db:up
./scripts/run_e2e_next.sh
```

The suite's global setup starts `apps/web/e2e/support/fake-openai.ts`, a
local stand-in for the OpenAI API; `run_e2e_next.sh` points the app at it
(`OPENAI_BASE_URL`) with a synthetic CV (`apps/web/e2e/fakes/fake_cv.md`), so
the Run AI tests run the real route, SDK and Lingua gate with no key, cost or
data leaving the machine.

Status on 2026-11-19 (phase 3): all 25 tests pass on Next.js + Postgres;
on Flask 24 pass and the Run AI test is skipped.

## Fixed in the Flask app while building the contracts

- Chip counts sorted timeline steps without their dates (the projection
  fetched `application_timeline.step` only), so a Reapplied after a Rejected
  counted as Rejected on the chip but Applied in the list. `/api/stats` now
  reads the dated timeline.

## Known issue found while pinning the clock

The current code mixes naive local time (`clock.now()`) and naive UTC
(`clock.utcnow()`): Log Job without a date, link replacement, and the
details / AI save paths stamp UTC; everything else stamps local time.
GitHub Actions runs with `TZ=Europe/Berlin`, Render with UTC. The same field
can therefore be one or two hours apart depending on where it was written,
and a job logged just after midnight lands on the previous day in the
heatmap. Phase 0 keeps this behaviour (the snapshots record it). The
Postgres schema fixes it with `timestamptz` columns and one rule for
writing times.
