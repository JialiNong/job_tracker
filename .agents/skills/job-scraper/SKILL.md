---
name: job-scraper
description: >-
  Project map for the personal job tracker: hard rules, change tiers
  (which tests / UI check / review each kind of change needs), and an
  index of detailed references (Web UI, impact check, matching +
  pipeline, entry points + config). Use when changing scrapers,
  matching, pipeline, Telegram, docs/architecture, or the Tracker UI.
---

# Job Scraper — project map

Live stack: **Next.js 15 + Postgres** (Vercel / Neon). Daily ingest: `packages/pipeline` + `packages/matching` on GitHub Actions. LinkedIn / Indeed browser scrapers are Python, run from the Mac. Flask + Mongo have been removed. Code structure and React / TS style: [nextjs-typescript](../nextjs-typescript/SKILL.md).

Read **only** the reference the change needs. A one-line enum change does not need the whole map.

## Hard rules

- **English** for UI copy, `docs/`, comments, commit messages, logs. Chat may follow the user's language.
- **No commits** unless the user asks. Never commit `.env*` or secrets.
- **Impact check**: grep every touched field / component and update its neighbours in the same change. Checklist: [references/impact-check.md](references/impact-check.md).
- **Architecture doc**: if the flow changes (CLI / script step / Telegram command, scraper order, title / language gates, matcher rules or weights, tables written by the pipeline), update [`docs/architecture.md`](../../../docs/architecture.md) in the same turn.
- Fail-open where the code already does. No drive-by refactors.

## Change tiers (decide first, then do only what the tier asks)

Pick the **highest** tier any part of the change hits.

| Tier | Typical change | During the turn | `check_ui.sh` | Review |
|------|----------------|-----------------|---------------|--------|
| **Trivial** | Add a value to an existing enum / allowlist, label or copy, config constant, rename, docs, ≤ ~50 lines of plain logic | Nothing extra. Update the existing test if one asserts the list | No | None |
| **Normal** | Feature or bugfix in logic, new data field, filter, count, form field | Add / update unit tests; run the Vitest package you touched (`pnpm --filter <pkg> test`) | Only if pixels move (see Layout) | One `change-reviewer` round |
| **Layout** | `apps/web/public/static/css/**`, overlays / sheets / drawers / dropdowns, toolbar or filter layout, select styling, ids/classes the CSS targets | Phone + desktop rules in [references/web-ui.md](references/web-ui.md) | **Yes** | One `change-reviewer` round if the overlay structure changed; else none |
| **Sensitive** | New or changed auth / session / middleware; a new route, or new inputs on an existing one; rendering scraped HTML or user URLs; secrets / env; a Prisma migration that alters existing columns; Telegram commands; CDP / Chrome | As Normal, plus the matching e2e suite (`./scripts/run_tests.sh <suite>`) | If pixels move | `change-reviewer` + `security-reviewer`, max 2 rounds ([change-review-loop](../change-review-loop/SKILL.md)) |

Adding a value to an allowlist that a token route already checks (e.g. a new agent name) is **Trivial**, not Sensitive.

## When tests run (do not run the full suite every turn)

| When | What runs | Who |
|------|-----------|-----|
| While editing | Only the unit tests for the package you touched, per the tier above | Agent |
| `git commit` | `.githooks/pre-commit`: ESLint on staged files, Vitest for every package, Python scraper unit tests (~15 s) | Git hook |
| Push to a branch / PR | `.github/workflows/tests.yml`: lint, typecheck, Vitest, Python unit tests, Next.js e2e, UI layout check, on a throwaway Postgres | CI |
| Layout tier, while iterating | `./scripts/check_ui.sh` (phone + desktop overlay / layout contracts, screenshots to look at) | Agent |
| Matcher rules or weights | `pnpm --filter @tracker/pipeline eval` | Agent |

Merge with `./scripts/merge_when_green.sh`: it pushes the branch, waits for its CI run, and merges into `main` only if green. Run `./scripts/run_tests.sh e2e` locally only when debugging a failure or when the user asks.

## References (read on demand)

| File | Read when |
|------|-----------|
| [references/web-ui.md](references/web-ui.md) | Tracker React / CSS: phone vs desktop, `--phone-ctrl-h`, `check_ui.sh`, first-load order |
| [references/impact-check.md](references/impact-check.md) | Normal or higher tier: neighbour checklist by kind of change |
| [references/matching-pipeline.md](references/matching-pipeline.md) | Matcher, weights, title / language gates, funnel |
| [references/entry-points-config.md](references/entry-points-config.md) | Entry points, Python scraper conventions, where config knobs live |

## Final report

Say which tier you picked, which tests ran (or that none were needed), any architecture-doc update, and the review outcome if a review ran.
