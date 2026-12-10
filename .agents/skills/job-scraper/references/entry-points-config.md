## Entry points

Daily production ingest runs without the Mac: **GitHub Actions** (API / ATS → Postgres) and scheduled **Cursor / Claude** screens (`POST /api/agent/jobs` on Vercel). The browser scrapers are on-demand from the Mac.

| Entry | Role |
|-------|------|
| GitHub Actions → `packages/pipeline` (`pnpm pipeline sources`) | **Daily.** Arbeitnow / Bundesagentur / company ATS (Adzuna opt-in) → title gates, dedup, JD language → AI matcher → Telegram. See `docs/job_sources.md` |
| `POST /api/agent/jobs` (`Authorization: Bearer AGENT_API_TOKEN`) | **Daily (scheduled agents).** Already screened: link-only Tracker stubs, no title gates, no matcher (`apps/web/src/server/agent.ts`) |
| `pnpm pipeline scrape` / `scripts/run_jobs.sh` / Telegram `/jobs` | Indeed + LinkedIn parallel lanes on the Mac; cards written to Postgres |
| `pnpm --filter @tracker/web dev` | Next.js tracker (http://localhost:3000) |
| `src/tg/bot.py` | `/start` `/test` `/jobs` `/linkedin` `/indeed` `/indeed_ok` (`/jobs`, `/linkedin`, `/indeed` start scrapers; the single-lane ones pass `--only` to `pnpm pipeline scrape`) |
| `/timeouts` | Review title-qualified scrape timeouts; add to Tracker as pending |

Schedules live in GitHub Actions and the agents' own schedulers. Do not add a cron / launchd job on the Mac. `./scripts/start_ui.sh` still boots **Flask** — not the live app.

## Code conventions

TypeScript / Next.js: **[nextjs-typescript](../../nextjs-typescript/SKILL.md)** (layers, React Compiler, `.js` imports in packages, 500/700 split).

Python (scrapers + fallback Flask only):

- **Python 3.12**, packages under `src/` installed with `pip install --no-deps -e .`. Never add `sys.path` edits.
- Layers, top → bottom: `web` / CLI → `services` → `scrapers`, `matching`, `sources` → `core`. A lower layer never imports a higher one (`tests/test_architecture.py`).
- Prefer shared helpers in `src/core/` and config in `src/core/config.py`. Keyword lists there are exported to `packages/pipeline/src/config.generated.json` (`scripts/tools/export_pipeline_config.py`).
- Playwright talks to an existing Chrome via CDP (`CDP_URL` / port 9222). Do not close the user’s Chrome session from scrapers.
- Fail-open where the current code already does unless the user asks to tighten.
- Keep changes scoped: no drive-by refactors; no new markdown files unless asked (architecture updates are required when flow changes).
- Do not commit unless the user asks.

File size (~500 look for a split, ~700 split in the same PR) applies to Python too: see the nextjs-typescript skill.

## Config knobs (where to edit)

| Concern | Location |
|---------|----------|
| Search keywords / title auto-pass / title blacklist | `src/core/config.py`, then `python3 scripts/tools/export_pipeline_config.py` (TS reads `packages/pipeline/src/config.generated.json`) |
| Tracker company blocklist / match score weights | `packages/matching/src/weights.ts` (keep Python `src/core/config.py` in sync if the scraper path still scores) |
| Indeed / LinkedIn URLs & selectors | `*_CONFIG` in `src/core/config.py` |
| Scrape window / pages | `/jobs [days] [linkedin_hours] [pages]` → `run_jobs.sh`; default pages `FULL_MAX_PAGES` |
| Match threshold / models | `.env` (`MATCH_THRESHOLD`, `MATCH_JOB_MODEL`, `MATCH_COMPANY_MODEL`, `MATCH_REASONING`, `OPENAI_API_KEY`); `AI_MODEL` is only the scrape-time title check |
| Telegram destination | `.env` (`TELEGRAM_BOT_TOKEN`, `TELEGRAM_ALLOWED_USER_ID`, `TELEGRAM_CHAT_ID`, `TELEGRAM_MESSAGE_THREAD_ID`) |
| Matching rules (model) | `docs/matching_rules.md` |
| Web session / agent token | `apps/web/.env.local` (`SESSION_SECRET`, `TRACKER_USERNAME`, `TRACKER_PASSWORD_HASH`, `AGENT_API_TOKEN`) |

