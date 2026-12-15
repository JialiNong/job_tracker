---
name: nextjs-typescript
description: >-
  TypeScript and Next.js 15 App Router conventions for this pnpm monorepo
  (apps/web, packages/core, matching, pipeline, db). Use when editing
  React pages, route handlers, Prisma, Vitest, or workspace packages.
  Not NestJS. Covers layer splits, project decisions lint cannot check,
  NodeNext .js imports in packages, and the 500/700-line file split.
---

# Next.js + TypeScript

Read this skill before changing `apps/web` or `packages/*`. Product rules, change tiers and test triggers are in the **job-scraper** skill.

This repo is **Next.js 15** (App Router) + **React 19** + **TypeScript 5.8**. It is not NestJS: no modules, `@Injectable`, or Nest controllers.

## Project decisions (the model's default would differ)

Only rules where this repo departs from a typical default and no tool enforces it. `pnpm lint` (root `eslint.config.mjs`) already blocks `useMemo` / `useCallback` (React Compiler is on), client imports of Prisma / `@/server`, and the package layer imports below; `tsc` enforces `strict`. A `react-hooks/refs` finding means React Compiler skips that component; `set-state-in-effect` and `purity` are advice and do not stop compilation. Fix the pattern first; if the effect is genuinely needed, disable that one line with a reason.

- Named exports. Default export only where Next.js requires it (`page.tsx`, `layout.tsx`, `route.ts`, `middleware.ts`, `next.config.ts`). No `any` without a one-line comment saying why.
- **Relative imports in `packages/*` keep the `.js` suffix** (`./status.js` for `status.ts`; NodeNext). `apps/web` uses `@/…` without a suffix.
- Next.js 15: `params` and `searchParams` are **Promises**: `const { id } = await params`.
- Authenticated JSON routes: `export const dynamic = "force-dynamic"`.
- `"use client"` only at the interactive boundary. `page.tsx` stays a server component that loads CSS + `<Providers>` + `<Suspense>` around the client app.
- Adjusting state during render to sync from the URL is OK (see `TrackerApp` search box). Do not add an effect for that.

## Layers (hard rule)

Lower never imports higher. Put work in the lowest layer that can hold it.

```text
apps/web/src/app            pages + route handlers (thin)
apps/web/src/components     React UI
apps/web/src/lib            client API, formatters, HTTP helpers (no Prisma)
apps/web/src/server         Prisma reads/writes, agent push, fetch-details
packages/pipeline           ingest, sources, Telegram  → core, matching, db
packages/matching           language/quality gates, LLM labels, code score
packages/db                 Prisma schema + client
packages/core               pure rules (status, time, URLs) — no Prisma, no Next
python/                     Python scrapers + Telegram bot only
```

| Smell | What to do |
|-------|------------|
| Route handler grows query/filter logic | Move to `@/server/…`; keep the route as parse → call → `NextResponse` |
| Status / date / country rules next to Prisma | Move to `@tracker/core` so Vitest needs no database |
| Copying title / language / match-gate logic | Extend `@tracker/matching` or `@tracker/pipeline` |
| New Nest-style `services/` / `modules/` tree under `app/` | Do not. Use `server/` + packages |

Import direction is enforced by `pnpm lint`.

## File size, reuse, and structure (hard rule)

Applies to TypeScript and Python: past **~500 lines**, look for a split; at **~700 lines**, split in the same PR unless the bulk is a data table.

Split by **responsibility**, not line cuts. Related files go in a folder (`components/tracker/card/`, `components/tracker/overview/`). A page that is still one component stays one file.

| Smell | What to do |
|-------|------------|
| Same helper or CSS on two pages | Shared module (`@/components/list`, `@/lib/…`, `apps/web/public/static/css/shared/`) |
| `JobCard.tsx` also owns timeline, batch, and filters | Card pieces in `card/`; page chrome in `TrackerApp` / `Toolbar` |
| Prisma in a React file | `server/` + a route |

## UI in this app (do not restyle)

- CSS lives in `apps/web/public/static/css/` (served as `/static/css/…`). No Tailwind, no CSS-in-JS, no new component library, no extra frontend framework.
- Fonts: EB Garamond + Plus Jakarta Sans (see `layout.tsx`). Phone control height: `--phone-ctrl-h` in `apps/web/public/static/css/base.css`.
- Match existing solid primary buttons and density. Do **not** apply a generic “distinctive redesign” skill to this tracker.
- Filters live in the URL. Server data lives in **TanStack Query**; after a write, **invalidate** — do not hand-patch the list.
- Phone vs desktop and `./scripts/check_ui.sh`: job-scraper `references/web-ui.md`.

## Data and auth

- Postgres through Prisma (`@tracker/db/client`). Ids are 24-hex strings (`isRecordId` in `@/lib/http.ts`).
- Login: iron-session cookie in `middleware.ts`. Agent ingest: `Authorization: Bearer AGENT_API_TOKEN` on `/api/agent/*` (not the login cookie).
- `TRACKER_READ_ONLY=1` refuses API writes (423). Do not bypass it.
- JSON helpers: `jsonError`, `readJsonObject`, `intParam` in `@/lib/http.ts`.
- Fail-open where the port already does (AI title check / language too-short → allow) unless the user asks to tighten.
- Run AI / Lingua: the Linux binary is too large for Vercel; hosted Run AI must keep the “runs locally” path. Do not bundle Lingua into the Vercel function.

## Tests for TS changes

- Unit: Vitest in the same package (`apps/web/test`, `packages/*/test`). No real Postgres in `@tracker/core` / matching / web unit tests. Mock Prisma or test pure functions.
- While editing, run only the package you touched (`pnpm --filter <pkg> test`). The pre-commit hook runs every Vitest package; CI runs Vitest + e2e on push. Which change needs what: **Change tiers** in the job-scraper skill.
- E2E is Playwright in TypeScript (`apps/web/e2e/tests/*.spec.ts`), run by `./scripts/run_e2e_next.sh` (Next.js + throwaway Postgres). Read and write the test DB through `e2e/support/store.ts` (Prisma), not raw SQL. Run it locally only to debug a CI failure or when the user asks.
- Overlay / viewport contracts stay in `./scripts/check_ui.sh`, not in E2E (Layout tier only).
- Matching or weight changes: keep `docs/matching_rules.md`, `packages/matching` schema, and `MATCH_WEIGHTS` aligned; run `pnpm --filter @tracker/pipeline eval` when the eval still applies.
- **No coverage % gate.** Domain packages (`@tracker/core`, `@tracker/matching`) should stay well covered; route handlers and pages are covered by e2e.

## Workflow

1. Pick the tier (job-scraper skill). Read this skill for layers and syntax.
2. Put code in the right layer; split at ~500/700.
3. Impact check neighbours in the same change.
4. Run what the tier asks (tests, `check_ui.sh`, review). Do not commit unless asked.
