/**
 * ATS boards found in the links of Tracker cards (agent push, Log Job,
 * scrapers): "jobs.ashbyhq.com/acme/<id>" -> { provider: "ashby", slug: "acme" }.
 *
 * Recomputed on every daily run and merged with config/ats_companies.json, so
 * no state is stored. The JSON always wins: an entry with "enabled": false
 * there also stops a board that Tracker links would add.
 */
import type { PrismaClient } from "@tracker/db/client";
import { isBlockedMatchCompany } from "@tracker/matching";
import { SKIP_TRACKER_COMPANY } from "./discover-ats.js";
import { type AtsEntry, isActiveEntry, readWatchlist } from "./sources/ats.js";
import type { Log } from "./sources/types.js";

/** One Tracker card's job, as far as board discovery needs it. */
export interface TrackerLinkRow {
  company: string;
  link: string;
  externalUrl: string | null;
}

type Board = Pick<AtsEntry, "provider" | "slug" | "host">;

// The slug ends up in a request URL (host or path), so only plain names pass
const PATH_SLUG = /^[a-z0-9][a-z0-9 ._-]*$/i;
const HOST_SLUG = /^[a-z0-9][a-z0-9-]*$/;
/** First path segments / subdomains that belong to the ATS itself, not to a company. */
const RESERVED = new Set(["api", "app", "apply", "careers", "embed", "help", "j", "jobs", "support", "v1", "view", "www"]);

/** The board behind a job link, or null when the link does not name one the pipeline can read. */
export function boardFromLink(link: string | null | undefined): Board | null {
  let url: URL;
  let segments: string[];
  try {
    url = new URL((link ?? "").trim());
    segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return null; // not a URL, or a malformed %-escape
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  const first = segments[0] ?? "";
  const inPath = (provider: string, slug: string): Board | null =>
    PATH_SLUG.test(slug) && !RESERVED.has(slug.toLowerCase()) ? { provider, slug } : null;
  const inHost = (provider: string, suffix: string): Board | null => {
    const slug = host.slice(0, -suffix.length);
    return HOST_SLUG.test(slug) && !RESERVED.has(slug) ? { provider, slug } : null;
  };

  if (/^(?:job-)?boards\.(?:eu\.)?greenhouse\.io$/.test(host)) {
    // Embedded form: /embed/job_app?for=acme&token=123
    return inPath("greenhouse", first === "embed" ? url.searchParams.get("for") ?? "" : first);
  }
  if (host === "jobs.lever.co") return inPath("lever", first);
  if (host === "jobs.eu.lever.co") return inPath("lever_eu", first);
  if (host === "jobs.ashbyhq.com") return inPath("ashby", first);
  if (host === "apply.workable.com") return inPath("workable", first);
  if (host.endsWith(".workable.com")) return inHost("workable", ".workable.com");
  if (host.endsWith(".recruitee.com")) return inHost("recruitee", ".recruitee.com");
  if (host.endsWith(".jobs.personio.de")) return inHost("personio", ".jobs.personio.de");
  if (host.endsWith(".jobs.personio.com")) {
    const board = inHost("personio", ".jobs.personio.com");
    return board && { ...board, host: "jobs.personio.com" };
  }
  return null;
}

const boardKey = (b: Board) => `${b.provider}\n${b.slug.toLowerCase()}`;

/**
 * Boards named by Tracker links that the watchlist file does not mention
 * (enabled or not). Recruiters, job boards and blocked companies are left out.
 * With several cards on one board, the first row's company name is used.
 */
export function newBoardsFromLinks(rows: TrackerLinkRow[], watchlist: AtsEntry[]): AtsEntry[] {
  const seen = new Set(watchlist.filter((e) => e.provider && e.slug).map(boardKey));
  const out: AtsEntry[] = [];
  for (const row of rows) {
    const board = boardFromLink(row.link) ?? boardFromLink(row.externalUrl);
    if (!board || seen.has(boardKey(board))) continue;
    const company = row.company.trim() || board.slug;
    if ([company, board.slug].some((n) => SKIP_TRACKER_COMPANY.test(n) || isBlockedMatchCompany(n))) continue;
    seen.add(boardKey(board));
    out.push({ company, ...board });
  }
  return out;
}

/** newBoardsFromLinks for every Tracker card (jobs with an Application; Unmatched jobs do not count). */
export async function trackerBoards(prisma: PrismaClient, watchlist: AtsEntry[]): Promise<AtsEntry[]> {
  const rows = await prisma.job.findMany({
    where: { application: { isNot: null } },
    select: { company: true, link: true, externalUrl: true },
    orderBy: [{ scrapedAt: "asc" }, { id: "asc" }], // oldest first: the company name stays stable between runs
  });
  return newBoardsFromLinks(rows, watchlist);
}

/** What the daily run fetches: the enabled watchlist entries plus the boards found in Tracker links. */
export async function loadBoards(prisma: PrismaClient, log: Log = console.log): Promise<AtsEntry[]> {
  const watchlist = await readWatchlist();
  let found: AtsEntry[] = [];
  try {
    found = await trackerBoards(prisma, watchlist);
  } catch (err) {
    log(`ATS: could not read Tracker links, using the watchlist file only — ${(err as Error).message}`);
  }
  if (found.length) {
    log(`ATS: ${found.length} board(s) added from Tracker links: ${found.map((b) => `${b.company} (${b.provider}:${b.slug})`).join(", ")}`);
  }
  return [...watchlist.filter(isActiveEntry), ...found];
}
