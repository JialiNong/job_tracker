/**
 * Find which ATS a company uses (and its board slug) for
 * config/ats_companies.json — the single shared watchlist, also read by
 * src/sources/ats.ts (loadWatchlist). TS port of
 * scripts/tools/discover_ats.py, plus --revalidate (no Python equivalent).
 *
 * Slug guesses ("Buying Labs GmbH" → buyinglabs, buying-labs, buying) are
 * probed against every provider in src/sources/ats.ts; a hit needs at least
 * one open role (several providers answer 200 + empty list for any slug, so
 * an empty board is never a hit) plus a matching board name where the
 * provider reports one (Greenhouse, Workable, Recruitee).
 *
 * Re-validation (--revalidate, in the CLI) probes each watchlist entry's own
 * provider + slug and reports boards with zero open roles as stale
 * *candidates*: "no open roles right now" and "slug no longer exists" are
 * indistinguishable, so review before removing. Fetch errors are reported
 * separately as `failed`, not stale.
 *
 * Pure + injectable: fetchBoard / fetchJson are injected so tests run with
 * no DB and no network.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { isGermanyOrRemote } from "@tracker/core";
import { isBlockedMatchCompany } from "@tracker/matching";
import { config } from "./config.js";
import { normalizeCompany } from "./dedup.js";
import { getJson } from "./http.js";
import { PROVIDERS, loadWatchlist, watchlistPath, type AtsEntry } from "./sources/ats.js";
import type { SourceJob } from "./sources/types.js";

const C = config.ATS_CONFIG;

/** Recruiters / job boards / big corps on their own career systems: never an ATS board. */
export const SKIP_TRACKER_COMPANY =
  /recruit|staffing|talent|jobgether|instaffo|hiredbuddy|michael page|harvey nash|agile professionals|indeed|amazon|google|sap\b|accenture|infosys|hcltech|siemens|airbus/i;

export interface AtsHit {
  company: string;
  provider: string;
  slug: string;
  openRoles: number;
  germanyOrRemoteRoles: number;
  boardName: string;
  /** Personio boards on jobs.personio.com (AtsEntry.host). */
  host?: string;
}

export interface StaleBoard {
  company: string;
  provider: string;
  slug: string;
  openRoles: number;
}

export interface FailedBoard extends StaleBoard {
  error: string;
}

export interface RevalidateResult {
  checked: number;
  stale: StaleBoard[];
  failed: FailedBoard[];
}

export type FetchBoard = (entry: AtsEntry) => Promise<SourceJob[]>;
export type FetchJson = (url: string) => Promise<unknown>;

export interface DiscoverDeps {
  fetchBoard?: FetchBoard;
  fetchJson?: FetchJson;
}

const defaultFetchBoard: FetchBoard = (entry) => PROVIDERS[entry.provider]!(entry);

/** One row of `prisma.job.groupBy({ by: ["company"], _count: { _all: true }, … })`. */
export interface TrackerCompanyRow {
  company: string;
  _count: { _all: number };
}

export function slugCandidates(company: string): string[] {
  const core = normalizeCompany(company);
  const words = core
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (!words.length) return [];
  const cands = [words.join(""), words.join("-")];
  if (words.length > 1 && words[0]!.length >= 4) cands.push(words[0]!);
  cands.push(company.toLowerCase().replace(/[^a-z0-9]+/g, ""));
  const out: string[] = [];
  for (const c of cands) {
    if (c && !out.includes(c) && c.length >= 2) out.push(c);
  }
  return out;
}

/** Substring either way on the spaceless normalised names. */
export function namesMatch(a: string, b: string): boolean {
  const x = normalizeCompany(a).replace(/ /g, "");
  const y = normalizeCompany(b).replace(/ /g, "");
  return Boolean(x && y) && (x.includes(y) || y.includes(x));
}

/** Company name the board reports, when the provider exposes one (Greenhouse / Workable / Recruitee only). */
export async function boardName(provider: string, slug: string, fetchJson: FetchJson = getJson): Promise<string | null> {
  try {
    if (provider === "greenhouse") {
      const data = (await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${slug}`)) as { name?: string } | null;
      return data?.name ?? null;
    }
    if (provider === "workable") {
      const data = (await fetchJson(`https://apply.workable.com/api/v1/widget/accounts/${slug}`)) as { name?: string } | null;
      return data?.name ?? null;
    }
    if (provider === "recruitee") {
      const data = (await fetchJson(`https://${slug}.recruitee.com/api/offers/`)) as
        | { offers?: { company_name?: string }[] }
        | null;
      const offers = data?.offers ?? [];
      return offers.length ? offers[0]?.company_name ?? null : null;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Roles at a location in Germany, remote, or with no location at all —
 * the lenient @tracker/core check Python used (not the pipeline's strict
 * one), with an empty location counting as DE/remote like Python's
 * `not j.location or is_germany_or_remote(j.location)`.
 */
export function countGermanyOrRemote(jobs: Pick<SourceJob, "location">[]): number {
  return jobs.filter((j) => !j.location || isGermanyOrRemote(j.location)).length;
}

/**
 * Probe one (company, provider, slug) guess. Returns a hit, or null when
 * the board is empty, the reported board name belongs to another company,
 * or a first-word-only guess has no reported name to confirm it.
 */
export async function probeBoard(
  company: string,
  provider: string,
  slug: string,
  deps: DiscoverDeps = {},
): Promise<AtsHit | null> {
  const fetchBoard = deps.fetchBoard ?? defaultFetchBoard;
  let jobs: SourceJob[];
  try {
    jobs = await fetchBoard({ company, provider, slug });
  } catch {
    return null;
  }
  if (!jobs.length) return null;
  const reported = await boardName(provider, slug, deps.fetchJson ?? getJson);
  if (reported && !namesMatch(reported, company)) return null; // same slug, different company
  const raw = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const fullSlug = slugCandidates(company).slice(0, 2).includes(slug) || slug === raw;
  const verified = Boolean(reported) || fullSlug;
  if (!verified) return null; // first-word-only guess with no name to confirm it
  return {
    company,
    provider,
    slug,
    openRoles: jobs.length,
    germanyOrRemoteRoles: countGermanyOrRemote(jobs),
    boardName: reported ?? "",
  };
}

/** Best hit per (company, provider), most open roles; lever / lever_eu collapse into one. */
export function bestHits(hits: AtsHit[]): AtsHit[] {
  const best = new Map<string, AtsHit>();
  for (const hit of hits) {
    const key = `${hit.company}\n${hit.provider.replace("_eu", "")}`;
    const prev = best.get(key);
    if (!prev || hit.openRoles > prev.openRoles) best.set(key, hit);
  }
  return [...best.values()].sort((a, b) =>
    a.company.toLowerCase().localeCompare(b.company.toLowerCase()) || a.provider.localeCompare(b.provider),
  );
}

/** Probe every slug guess × every provider for each company, `max_workers` boards at a time. */
export async function discover(companies: string[], deps: DiscoverDeps = {}): Promise<AtsHit[]> {
  const providers = Object.keys(PROVIDERS);
  const tasks: [string, string, string][] = [];
  for (const company of companies) {
    for (const slug of slugCandidates(company)) {
      for (const provider of providers) tasks.push([company, provider, slug]);
    }
  }
  const results: (AtsHit | null)[] = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      const [company, provider, slug] = tasks[i]!;
      results[i] = await probeBoard(company, provider, slug, deps);
    }
  };
  await Promise.all(Array.from({ length: Math.min(C.max_workers, Math.max(tasks.length, 1)) }, worker));
  return bestHits(results.filter((r): r is AtsHit => r !== null));
}

/**
 * Count the open roles of boards whose provider + slug are already known
 * (from Tracker links, src/ats-links.ts): no slug guessing, no name check.
 */
export async function probeKnownBoards(
  entries: AtsEntry[],
  deps: DiscoverDeps = {},
): Promise<{ hits: AtsHit[]; failed: FailedBoard[] }> {
  const fetchBoard = deps.fetchBoard ?? defaultFetchBoard;
  const hits: AtsHit[] = [];
  const failed: FailedBoard[] = [];
  let next = 0;
  const worker = async () => {
    while (next < entries.length) {
      const entry = entries[next++]!;
      const base = { company: entry.company ?? entry.slug, provider: entry.provider, slug: entry.slug };
      try {
        const jobs = await fetchBoard(entry);
        hits.push({ ...base, openRoles: jobs.length, germanyOrRemoteRoles: countGermanyOrRemote(jobs), boardName: "", host: entry.host });
      } catch (err) {
        failed.push({ ...base, openRoles: 0, error: (err as Error).message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(C.max_workers, entries.length) }, worker));
  const byCompany = (a: { company: string }, b: { company: string }) =>
    a.company.toLowerCase().localeCompare(b.company.toLowerCase());
  return { hits: hits.sort(byCompany), failed: failed.sort(byCompany) };
}

/**
 * Re-validate the watchlist: probe each entry's own provider + slug.
 * A board with zero open roles is stale — a *candidate* for removal, not
 * proven dead (several providers answer 200 + empty list for any slug).
 * Fetch errors land in `failed`, not `stale`.
 */
export async function revalidateBoards(
  entries?: AtsEntry[],
  deps: DiscoverDeps = {},
): Promise<RevalidateResult> {
  const list = entries ?? (await loadWatchlist());
  const fetchBoard = deps.fetchBoard ?? defaultFetchBoard;
  const stale: StaleBoard[] = [];
  const failed: FailedBoard[] = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const entry = list[next++]!;
      const base = { company: entry.company ?? entry.slug, provider: entry.provider, slug: entry.slug, openRoles: 0 };
      try {
        const jobs = await fetchBoard(entry);
        if (!jobs.length) stale.push(base);
      } catch (err) {
        failed.push({ ...base, error: (err as Error).message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(C.max_workers, Math.max(list.length, 1)) }, worker));
  const byCompany = (a: StaleBoard, b: StaleBoard) =>
    a.company.toLowerCase().localeCompare(b.company.toLowerCase()) || a.provider.localeCompare(b.provider);
  return { checked: list.length, stale: stale.sort(byCompany), failed: failed.sort(byCompany) };
}

/**
 * Tracker company names from `prisma.job.groupBy` rows (Jobs with an
 * Application = Tracker cards; there is no matched_jobs table in Postgres).
 * Merges by normalised company, most jobs first, skipping recruiters /
 * job boards / big corps and MATCH_BLOCKED_COMPANIES; parentheticals are
 * stripped from the kept display name, like the Python tool.
 */
export function trackerCompanyNames(rows: TrackerCompanyRow[], limit: number): string[] {
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  for (const row of rows) {
    const name = (row.company ?? "").trim();
    const key = normalizeCompany(name);
    if (!key || SKIP_TRACKER_COMPANY.test(name)) continue;
    if (isBlockedMatchCompany(name)) continue;
    counts.set(key, (counts.get(key) ?? 0) + row._count._all);
    if (!names.has(key)) names.set(key, name.replace(/\s*\(.*?\)\s*/g, " ").trim());
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1]) // stable: ties keep first-seen (groupBy) order
    .slice(0, limit)
    .map(([key]) => names.get(key)!);
}

/**
 * Append hits to the watchlist (skipping boards already listed and boards
 * with no DE/remote roles), sorted by company. Returns the number added.
 */
export async function writeWatchlist(hits: AtsHit[], path: string = watchlistPath()): Promise<number> {
  let data: { companies: AtsEntry[] } = { companies: [] };
  if (existsSync(path)) data = JSON.parse(await readFile(path, "utf8"));
  const existing = new Set(data.companies.map((e) => `${e.provider}\n${e.slug}`));
  let added = 0;
  for (const hit of hits) {
    if (existing.has(`${hit.provider}\n${hit.slug}`) || !hit.germanyOrRemoteRoles) continue;
    data.companies.push({ company: hit.company, provider: hit.provider, slug: hit.slug, ...(hit.host ? { host: hit.host } : {}) });
    existing.add(`${hit.provider}\n${hit.slug}`);
    added += 1;
  }
  data.companies.sort((a, b) => (a.company ?? "").toLowerCase().localeCompare((b.company ?? "").toLowerCase()));
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(data, null, 2)}\n`, "utf8");
  return added;
}
