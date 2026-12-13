# Agent instructions

Cursor, Claude Code, and Codex all read this file. Keep it short; procedures live in skills.

## Stack (do not confuse)

- **Live tracker:** Next.js 15 App Router + React 19 + Postgres (Neon / local Docker). Vercel hosts the web app.
- **Daily ingest:** `packages/pipeline` on GitHub Actions, then `packages/matching`. Writes go to Postgres.
- **Browser scrapers** (LinkedIn / Indeed) + Telegram bot: still Python, all under `python/` (src, tests, scripts), on-demand from the Mac. `pnpm pipeline scrape` writes those cards to Postgres.
- **Flask + Mongo have been removed.** The live tracker is Next.js + Postgres; the legacy Python app is gone.

This is Next.js, not NestJS. No Nest modules, decorators, or DI.

## Always

- **English** for UI copy, `docs/`, comments, commit messages, and filter logs. Chat with the user may follow their language.
- Do **not** commit unless the user asks. Never commit `.env`, `.env.local`, or secrets.
- **Pick the change tier first** (Trivial / Normal / Layout / Sensitive, table in the job-scraper skill). It decides which tests, whether `./scripts/check_ui.sh` runs, and which reviewers. A Trivial change (enum value, label, config constant) gets no reviewer and no extra test run.
- **Impact check** in the same change: grep every touched field/component; update Clear/reset, filters, counts, old records, and sibling pages.
- UI edits: phone and desktop, no hover-only paths, shared `--phone-ctrl-h`. `./scripts/check_ui.sh` only when pixels can move (CSS, overlays, layout), not for logic-only component edits.
- When a review is due, run it in a fresh context (reviewer agents, diff only), not in the implementing chat.

## Skills (one copy, three tools)

Canonical files: `.agents/skills/<name>/SKILL.md`. Symlinked to `.claude/skills/` and `.cursor/skills/` so each tool can discover them.

| Skill | When |
|-------|------|
| `job-scraper` | Project map: hard rules, change tiers, when tests run; references for Web UI, impact check, matching, config |
| `nextjs-typescript` | Next.js / React / pnpm packages — syntax, layers, splits |
| `change-review-loop` | After code: review scaled to the tier (none / one `change-reviewer` round / + `security-reviewer`) |

Reviewer prompts: `.agents/reviewers/` (linked from `.cursor/agents/` and `.claude/agents/`).

## Tests

```bash
./scripts/run_tests.sh tracker|fetch|unmatched|timeouts|log-job|matching|scrape|ui
./scripts/run_tests.sh unit    # Vitest only
./scripts/run_tests.sh e2e     # Next.js browser suite
pnpm lint                      # ESLint (React Compiler, hooks, layer imports)
```

When tests run: while editing, only the package you touched; on `git commit`, `.githooks/pre-commit` (ESLint on staged files, Vitest, Python unit, ~15 s; enable with `git config core.hooksPath .githooks`); on push / PR, `.github/workflows/tests.yml` (adds full lint, typecheck, the Next.js e2e and the UI layout check). Merge with `./scripts/merge_when_green.sh` (waits for green CI). Run e2e locally only to debug a failure. No coverage gate.

## More

Funnel and gates: `.agents/skills/job-scraper/SKILL.md` and `docs/architecture.md` (some matcher diagrams still use Mongo-era names such as `matched_jobs` — prefer this file and `README.md` for entry points). Matching rules: `docs/matching_rules.md`.
