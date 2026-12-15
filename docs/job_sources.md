# Job Sources — every way a job gets into Job Scraper

This page lists **all the ways jobs reach the database / Tracker**, what each one is good for, how it runs, and how to set it up. For the internal filter → match flow see [`architecture.md`](./architecture.md).

---

## 1. Overview

There are **5 ways to get jobs**, plus 2 ways to rescue jobs the pipeline already saw.

| # | Way | Sources | Runs where / when | Needs | `jobs.source` | Tracker `origin` |
|---|-----|---------|-------------------|-------|---------------|------------------|
| 1 | **Browser scrapers** | LinkedIn, Indeed | Your Mac, on demand (Telegram `/jobs` → `pnpm pipeline scrape`) | Mac on, debug Chrome, sometimes an Indeed captcha | `linkedin`, `indeed` | `pipeline` |
| 2 | **Public job APIs** | Arbeitnow, Bundesagentur für Arbeit (Adzuna: opt-in, paid) | GitHub Actions, **daily 09:17 UTC** (10:17 Berlin in winter; Mac can be off), or by hand | Nothing (Adzuna: paid key) | `arbeitnow`, `arbeitsagentur`, `adzuna` | `api` |
| 3 | **Company ATS boards** | Greenhouse, Lever, Ashby, Personio, Recruitee, Workable — for companies on the watchlist or linked from a Tracker card | Same daily GitHub Actions run | Watchlist `config/ats_companies.json` + ATS links on Tracker cards | `ats` (+ `ats_provider`, `ats_slug`) | `api` |
| 4 | **Manual Log Job** | Any job URL you paste | Tracker web UI **Log Job** | — | `linkedin` / `indeed` / `manual` | `manual` |
| 5 | **Agent push** | Cursor and Claude daily screens (Gemini / GPT / Muse also accepted; Muse only via the HTTP endpoint) | Scheduled `POST /api/agent/jobs` on Vercel | `AGENT_API_TOKEN` | from the URL | `agent` |

Rescue paths (not new sources):

- **Unmatched → Can Apply**: a job the matcher scored below 7.0 that you still want → copied to the Tracker.
- **Timeouts → Add as Not Applied**: a job whose detail page did not load during scraping.

Ways 1–3 go through the same filters and the same AI matcher. Only jobs scoring ≥ `MATCH_THRESHOLD` (7.0) appear on the Tracker; the rest stay on Unmatched. Way 4 (Log Job) and way 5 (agent push) put a new URL on the Tracker directly. Agent push is a **scheduled extra source**, not a manual paste: Cursor and Claude already screened the posting with their own models, so it does not run the matcher again. If that URL is already in `jobs` / `timeout_jobs`, the write is skipped (Unmatched is not copied onto Tracker) and the response is `below_threshold` so the agent can say the matcher already rejected it. Those skips are tagged `agent_recommended_by` and show on Overview that day plus the Unmatched **Agent recommended** chip.

---

## 2. Which way finds what

| Way | Strength | Weakness |
|-----|----------|----------|
| LinkedIn / Indeed | Biggest volume, English startup roles | Fragile (DOM changes, captchas), against the sites' ToS, needs the Mac |
| Arbeitnow | Full JD, tech-focused, English-heavy, no key | Small (~100 jobs/day across all of Europe), no search; ~50% are outside Germany |
| Bundesagentur | Most complete German job database | Mostly German-language postings (dropped by the English gate), many traditional employers |
| Adzuna (opt-in) | Proper search API across many boards | **Paid** (25 trial calls, then £8/month); only a ~500-char teaser, so the full JD comes from following the link (best effort) |
| Company ATS | First-hand data, full JD, new roles show up before the boards | Only covers companies on the watchlist or with an ATS link on a Tracker card |
| Log Job | Anything you paste from a tab | Manual, one URL at a time |
| Agent push | Roles on company pages / boards the API watchlist does not cover; a second AI opinion | Depends on what the agent searched that day; no second matcher score |

**Language:** the Bundesagentur returns mostly German postings. The search uses the English `DEFAULT_KEYWORDS`, which already favours English postings. Any German JD is dropped by the language gate after the free detail call, before any AI cost. In the first dry run (1 day): 39 listings → 14 dropped by title blacklist, 14 by AI title check, 4 German, 1 duplicate, 1 saved (Zalando).

---

## 3. API sources and ATS boards (ways 2 + 3)

Code: `packages/pipeline/src/` (TypeScript port of the removed `python/src/sources/` Python modules; one module per source under `sources/`).

```
config/ats_companies.json      # ATS watchlist
packages/pipeline/src/ats-links.ts         # boards added from Tracker links
packages/pipeline/src/cli/discover-ats.ts  # find a company's ATS board
```

### 3.1 How each source is queried

| Source | Request | Time window | Notes |
|--------|---------|-------------|-------|
| Arbeitnow | `GET arbeitnow.com/api/job-board-api?page=N` | pages newest-first until older than `--days` | No search on the server: every listing is filtered locally (title must look like a dev role; **job URL host must be `arbeitnow.com`** — the feed also ships `.fr` / `.ch` / `.co.uk` / `.nl` / … which are dropped as outside DE) |
| Bundesagentur | `GET rest.arbeitsagentur.de/…/pc/v6/jobs?was=<keyword>&veroeffentlichtseit=<d>&pav=false&zeitarbeit=false` (header `X-API-Key: jobboerse-jobsuche`) then `pc/v4/jobdetails/<base64 refnr>` for the JD | `veroeffentlichtseit` only accepts 0/1/7/14/28, so the window is rounded up and also checked locally | `pav=false` drops private recruiting agencies, `zeitarbeit=false` drops temp staffing. v4 search is gone (403); v6 search has no description. The API is free and public but has no official docs (bundesAPI's community docs) |
| Adzuna | `GET api.adzuna.com/v1/api/jobs/de/search/N?what_phrase=<keyword>&max_days_old=<d>` | `max_days_old` | Teaser only: the funnel follows `redirect_url` and extracts the page text (trafilatura). If it is still short, the job is saved as `description_incomplete` and the matcher skips it at no cost |
| ATS | one request per watched company, from the file or from Tracker links (see table below) | none: boards list only open roles | Every run fetches every open role. Roles already in the DB are skipped, so only new openings cost anything |

| ATS provider | Endpoint |
|--------------|----------|
| Greenhouse | `boards-api.greenhouse.io/v1/boards/{slug}/jobs?content=true` |
| Lever (`lever` / `lever_eu`) | `api.lever.co/v0/postings/{slug}?mode=json` / `api.eu.lever.co/…` |
| Ashby | `api.ashbyhq.com/posting-api/job-board/{slug}` |
| Personio | `{slug}.jobs.personio.de/xml?language=en` (`"host": "jobs.personio.com"` to override) |
| Recruitee | `{slug}.recruitee.com/api/offers/` |
| Workable | `apply.workable.com/api/v1/widget/accounts/{slug}?details=true` |

### 3.2 Funnel (`sources/base.py: ingest`)

Cheapest checks first. The full JD is fetched, and the AI title check paid for, only after the free checks pass:

1. **Location / scope**: per-source policy
   - **Arbeitnow (URL host)**: keep only `arbeitnow.com` / `www.arbeitnow.com` (Germany board). Reject `arbeitnow.fr`, `.ch`, `.co.uk`, `.nl`, and other country TLDs — do not use the location string (it is often `"Hybrid"` or a foreign city).
   - `strict` (ATS: global companies): must name Germany or a German city, or be remote with no country (or EU/EMEA scope). Rejects "Austin, Texas" and "Remote - US".
   - `lenient`: the Tracker's `is_germany_or_remote` (location text; unused by Arbeitnow now).
   - `none` (Bundesagentur, Adzuna DE): already Germany-only.
2. **Title blacklist**: shared `TITLE_EXCLUDE_KEYWORDS` + API-only `API_TITLE_EXCLUDE_EXTRA` (VP, Director, New Grad, Internship, Werkstudent, …). The API-only list does not change LinkedIn / Indeed.
3. **On-topic title** (feeds without search: Arbeitnow, ATS): `FEED_TITLE_INCLUDE_PATTERNS` (engineer / developer / Entwickler / frontend / …).
4. **Dedup**: `job_id` already known, the same company + title seen earlier in this run (one role posted for 5 cities), or the same `dedup_key` already in `jobs`.
5. **Cross-source dedup**: same normalised company + title already saved from another source (e.g. LinkedIn). Skipped and counted as "dup of other board". Only the API sources check this; LinkedIn / Indeed behave as before.
6. **AI title check**: same as the browser scrapers (auto-pass keywords skip it).
7. **Fetch JD** if the listing did not include it → completeness flags.
8. **English only**: Lingua; non-English → `german_filtered`.
9. **Save** to `jobs` (`status=new`). The normal AI matcher then scores it.

### 3.3 Running it

```bash
pnpm pipeline sources                              # Arbeitnow + Bundesagentur + ATS, last 1 day, match + Telegram
pnpm pipeline sources --sources arbeitnow,arbeitsagentur,ats,adzuna   # include Adzuna (needs key)
pnpm pipeline sources --sources arbeitnow,ats --days 3
pnpm pipeline sources --dry-run                    # print what would be saved; no writes, no Telegram
pnpm pipeline sources --no-match --no-telegram     # save only
```

Telegram gets one summary (`🌐 API sources done … • Arbeitnow: 259 listed, 4 new saved, …` plus a matcher line like Agent push: `🎯 Matcher: 2 new on Tracker · 1 already stored · 3 below cut-off`) and then this run's **new** match cards only. Jobs that scored high but were already on the Tracker are counted in that line, not listed again. Cards include the company (for every source) and the source label. The Tracker and Unmatched pages show the same label as a coloured diamond badge: **ATS** (teal), **Bundesagentur** (red), **Arbeitnow API** (blue), **Adzuna API** (amber). Hover the badge to see the site, e.g. `jobs.ashbyhq.com`. The Source filter has the same four options.

---

## 4. Automatic daily run (no Mac needed)

`.github/workflows/api-sources-pg.yml` runs on GitHub's servers every day at 09:17 UTC (10:17 Berlin in winter, 11:17 in summer — after morning postings, before afternoon applications). The `:17` offset avoids GitHub skipping top-of-hour schedules under load. It runs `pnpm pipeline sources` (packages/pipeline), which writes to the Neon Postgres database the Tracker on Vercel reads. You can also start it by hand: GitHub → **Actions → API job sources (Postgres) → Run workflow** (choose days / sources).

The LinkedIn / Indeed lane cannot run there (it needs your logged-in Chrome and sometimes a human for Indeed's captcha), so it stays on Telegram `/jobs` on the Mac.

### One-time setup

1. **Push the branch / merge to `main`**. Scheduled workflows only run from the default branch.
2. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:

   | Secret | Value | Required |
   |--------|-------|----------|
   | `DATABASE_URL` | the Neon connection string (same as Vercel) | yes |
   | `OPENAI_API_KEY` | same as `.env` | yes |
   | `USER_PROFILE_MD` | the full contents of `docs/user_profile.md` (your CV; gitignored, so the runner needs it as a secret) | yes |
   | `TELEGRAM_BOT_TOKEN` | bot token from @BotFather (same as `.env`) | for Telegram |
   | `TELEGRAM_CHAT_ID` | the group the cards go to, e.g. `-100…` (same as `.env`) | for Telegram |
   | `TELEGRAM_MESSAGE_THREAD_ID` | forum topic id (Job Assistance) inside that group (same as `.env`) | optional: without it, messages go to the group's General topic |
   | `TELEGRAM_ALLOWED_USER_ID` | your personal Telegram user id (same as `.env`); only used as the chat when `TELEGRAM_CHAT_ID` is missing | optional |
   | `ADZUNA_APP_ID`, `ADZUNA_APP_KEY` | from developer.adzuna.com (**paid**: 25 trial calls, then £8/month) | optional: only if you also add `adzuna` to the run's sources |
   | `AI_MODEL`, `MATCH_THRESHOLD` | same as `.env` | optional |

3. Run it once by hand (**Run workflow**) and check the Telegram summary.

### Registration summary

| Source | Sign up? |
|--------|----------|
| Arbeitnow | No |
| Bundesagentur | No: the public client key `jobboerse-jobsuche` is built in |
| Company ATS boards | No |
| Adzuna | Yes, and **not free**: a new key is "Pending Activation" with 25 test calls; 5,000 calls/month costs £8/month. A daily run uses 6–12 calls, so it is off by default |

### Cost and limits

- GitHub Actions: free for public repos; private repos get 2,000 free minutes/month, and a daily run takes ~2–8 minutes.
- OpenAI: the AI title check costs fractions of a cent per title. The full match (with a company web lookup, cached per company) runs only on saved jobs. The **first ATS run** saves every currently open matching role (~70 in the first dry run). After that only new openings are saved.
- GitHub pauses scheduled workflows in a repo with no commits for 60 days. Any push, or one manual run, re-enables it. Scheduled runs are best-effort: GitHub may delay or skip them under load (especially at `:00`). The cron is therefore at `:17`.

---

## 5. Maintaining the ATS watchlist

The ATS feeds have no cross-company search: you can only ask "what is open at company X". That is why there is a watchlist.

### 5.1 Boards added automatically

At the start of every ATS run, `src/ats-links.ts` reads the links of all Tracker cards (agent push, Log Job, scrapers; not Unmatched) and takes the provider + slug from each ATS link: `jobs.ashbyhq.com/acme/…` → `ashby` / `acme`. Boards missing from the watchlist file are fetched in the same run, and the log lists them (`ATS: 3 board(s) added from Tracker links: …`).

- Nothing is stored: the list is recomputed every day. If all of a company's cards are deleted, its board is no longer fetched, unless you pin it in the file.
- Recruiters, job boards and `MATCH_BLOCKED_COMPANIES` are left out.
- **To stop a board, set `"enabled": false` in the file.** Deleting the entry is not enough while a Tracker card still links to that board.
- LinkedIn / Indeed links and company career pages (`acme.com/careers?gh_jid=…`) do not name the board. Add those companies by name.

### 5.2 Editing the file


```bash
# Seed / refresh from companies already on your Tracker (read-only on Postgres)
pnpm pipeline discover-ats --from-tracker --limit 250            # print hits
pnpm pipeline discover-ats --from-tracker --limit 250 --write    # add hits with DE/remote roles

# Pin the boards found in Tracker links (exact slugs, no guessing; read-only on Postgres)
pnpm pipeline discover-ats --from-links                          # print boards the file does not list
pnpm pipeline discover-ats --from-links --write                  # add those with DE/remote roles

# Add specific companies
pnpm pipeline discover-ats "Trade Republic" "Pitch" "Raycast" --write

# Re-check the companies already on the watchlist (new: no Python equivalent)
pnpm pipeline discover-ats --revalidate
```

How name discovery works (company names and `--from-tracker`): it guesses slugs from the name (`Buying Labs GmbH` → `buyinglabs`, `buying-labs`) and probes all 7 providers. A hit needs at least one open role, plus a matching company name where the provider reports one (Greenhouse, Workable, Recruitee). Several providers answer "200 OK, 0 jobs" for any slug, and short slugs collide ("scalable" is The Scalable Company, not Scalable Capital). **Review hits before `--write`.**

`--revalidate` probes each watchlist entry's own provider + slug and reports boards with zero open roles as stale candidates. Stale means no open roles right now, not proven dead — review before removing. Fetch errors are reported separately as failed, not stale.

Edit `config/ats_companies.json` by hand to add or stop a company:

```json
{"company": "n8n", "provider": "ashby", "slug": "n8n"}
{"company": "Canonical", "provider": "greenhouse", "slug": "canonical", "enabled": false}
```

The initial watchlist (80 companies) was seeded from the Tracker. Recruiters, marketplaces (Clera, Turing, Jobster) and name collisions were removed by hand. Companies with no public board (custom career sites, SmartRecruiters, Workday, JOIN) cannot be added; for those, keep using ways 1, 4 and 5.

Privacy note: the watchlist is committed to the repo. If the repo is public, it shows which companies you track.

---

## 6. Agent push (Cursor / Claude daily)

Code: `POST /api/agent/jobs` (`apps/web/src/server/agent.ts`, token `AGENT_API_TOKEN`).

Cursor and Claude each run a scheduled screen (search + their own AI filter), then POST the URLs they liked. This is a **data source**. It is not the same as using those agents to write code in this repo.

Why it skips the matcher: the agent already decided the role is a fit. Re-scoring would cost extra tokens and could drop a pick that should still appear on the board. New URLs are saved as link-only Tracker stubs (`origin=agent`, `recommended_by` = `cursor` / `claude` / …). Fetch details / Run AI later if a full JD and score are needed.

| Result | What happens |
|--------|----------------|
| New URL | Tracker card, `pending`, `ai_pending` |
| Already on Tracker / in `timeout_jobs` | Skip, no overwrite |
| Already on Unmatched | Skip copy; stamp `agent_recommended_by` so Overview and the Unmatched **Agent recommended** chip show the disagreement |
| Indeed short link with no job id, title + company sent | Tracker card under a stand-in id from title + company (`unresolved-<hash>`, so a re-push with a new short link is a duplicate), **Fix link** pill; paste the `viewjob?jk=` URL under Replace posting link |
| Cannot be saved | Listed in `failed_reasons` (`not_http`, `short_link_unresolved` without title/company, `no_job_id`, `save_failed`) |

Every push is recorded in `agent_push_runs`, with one entry per job. The Tracker shows today's pushes (Berlin day) above the list: per agent sent / saved / already stored / failed, then every job with its posting link and an Open card link, grouped as Fix the link, Not saved, Saved, Already on the Tracker (with how it got there: scraper, API source, Log Job or an earlier agent push, and its score), On Unmatched (score and the gate that stopped it), Waiting for the matcher, In Timeouts. Earlier days are not shown, so the banner clears at midnight.

Each job may also carry `tech_stack`, the posting's main frameworks / languages split by side, so the card row shows them without a JD. It is the same `jobs.tech_stack` field scraped jobs get from their JD when the AI match runs:

```json
{"url": "https://…", "title": "…", "company": "…", "reason": "…",
 "tech_stack": {"frontend": ["React", "Next.js"], "backend": ["Node.js", "Java"]}}
```

Arrays or comma-separated strings; at most 8 items per side, 40 characters each. Send `[]` for a side the posting does not mention. Whatever is stored first stays: a later push or Run AI does not change it, so a card pushed without `tech_stack` gets one from its JD once a JD is stored (Fetch details, a pasted JD, Run AI or the daily backfill). A flat list is also accepted and each item is sorted into a side by the JD tables, but names the tables do not know are dropped there. A stack already stored on the posting is never overwritten.

Some `to.indeed.com` links (from the Indeed connector) redirect to an encrypted `/uie/clk` URL behind a Cloudflare challenge, so no `jk=` is ever seen. Agents should always send `title` and `company` with each job.

Local runs use the same HTTP endpoint: `POST /api/agent/jobs` with `AGENT_API_TOKEN` (see [`setup.md`](./setup.md)).

The HTTP shape and token setup: [`setup.md`](./setup.md) (`AGENT_API_TOKEN`) and the header comment of `apps/web/src/server/agent.ts`.
