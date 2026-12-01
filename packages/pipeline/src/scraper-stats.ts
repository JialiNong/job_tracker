/**
 * Funnel counters for the Overview (scraper_totals + scraper_daily_stats by
 * Berlin day), as increment_scraper_stat in src/core/mongo/jobs.py.
 */
import { now as clockNow } from "@tracker/core";
import type { PrismaClient } from "@tracker/db/client";

export type ScraperStat = "titlePassedClicked" | "germanFiltered" | "aiTitleFiltered" | "detailTimeout";

export async function incrementScraperStat(prisma: PrismaClient, key: ScraperStat, amount = 1): Promise<void> {
  const now = clockNow();
  const day = new Date(`${now.toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" })}T00:00:00Z`);
  await prisma.scraperTotals.upsert({
    where: { id: 1 }, create: { id: 1, [key]: amount, updatedAt: now }, update: { [key]: { increment: amount }, updatedAt: now },
  });
  await prisma.scraperDailyStat.upsert({
    where: { day }, create: { day, [key]: amount, updatedAt: now }, update: { [key]: { increment: amount }, updatedAt: now },
  });
}

/** Warn on Telegram when one scrape lane saves more than this many jobs without a JD. */
export const EMPTY_JD_ALERT_THRESHOLD = 5;

/**
 * Telegram warning for a lane that saved many empty JDs (usually a changed
 * site selector), or null when the count is within the threshold.
 */
export function emptyJdAlert(name: string, emptyCount: number, threshold = EMPTY_JD_ALERT_THRESHOLD): string | null {
  if (emptyCount <= threshold) return null;
  return `⚠️ ${name}: ${emptyCount} jobs saved without a JD this run (more than ${threshold}). `
    + "The site layout may have changed; check the scraper log before the next run.";
}

/** Jobs from one source in this run that were saved with an empty description. */
export async function countEmptyJds(prisma: PrismaClient, runId: string, source: string): Promise<number> {
  return prisma.job.count({ where: { runId, source, descriptionEmpty: true } });
}
