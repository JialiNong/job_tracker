/**
 * The browser scrapers' per-run counts (python/src/scrapers/run_summary.py) as a
 * Telegram message. A scraper prints one line at exit:
 *
 *   RUN_SUMMARY {"cards": 184, "title_excluded": 104, ...}
 *
 * Numbers only, no job links: the match digest lists the jobs.
 */
export const RUN_SUMMARY_PREFIX = "RUN_SUMMARY ";

export type RunCounts = Partial<Record<
  | "cards" | "no_id" | "unreliable_id" | "title_excluded" | "ai_unrelated" | "already_stored"
  | "clicked" | "non_english" | "detail_timeout" | "saved" | "errors",
  number
>>;

/** The last RUN_SUMMARY line in the scraper output, or null. */
export function parseRunSummary(output: string): RunCounts | null {
  const lines = output.split(/\r?\n/).filter((l) => l.startsWith(RUN_SUMMARY_PREFIX));
  const last = lines[lines.length - 1];
  if (!last) return null;
  try {
    const parsed: unknown = JSON.parse(last.slice(RUN_SUMMARY_PREFIX.length));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    return out as RunCounts;
  } catch {
    return null;
  }
}

const join = (parts: [number | undefined, string][]) =>
  parts.filter(([n]) => n).map(([n, text]) => `${n} ${text}`).join(" · ");

/** Lines for the "scrape done" message; [] when there are no counts. */
export function formatRunCounts(c: RunCounts | null): string[] {
  if (!c) return [];
  const skipped = join([
    [c.title_excluded, "title excluded"], [c.ai_unrelated, "AI: unrelated title"],
    [c.already_stored, "already stored"], [c.no_id, "no job id"], [c.unreliable_id, "card not loaded"],
  ]);
  const opened = join([
    [c.saved, "saved"], [c.non_english, "non-English JD"], [c.detail_timeout, "detail timeout → Timeouts"],
  ]);
  return [
    `📥 ${c.cards ?? 0} cards read`,
    ...(skipped ? [`⏭ Skipped: ${skipped}`] : []),
    `🔎 ${c.clicked ?? 0} opened${opened ? `: ${opened}` : ""}`,
    ...(c.errors ? [`⚠️ ${c.errors} card errors`] : []),
  ];
}

/** The per-lane message sent when a scraper exits. */
export function scrapeDoneMessage(name: string, exitCode: number, counts: RunCounts | null): string {
  const head = exitCode === 0
    ? `🔍 ${name} scrape done — matching started.`
    : `⚠️ ${name} scrape failed (exit ${exitCode}) — matching saved jobs anyway.`;
  return [head, ...formatRunCounts(counts)].join("\n");
}
