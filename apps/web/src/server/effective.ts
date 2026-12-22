/**
 * Effective applications board (Overview). The JDs are read once, on the
 * first load, and stored in stats_cache (key "effective") with the manual
 * overrides; later loads only rebuild the counts from that stored copy.
 * New applications are not added on their own: delete the cache row to
 * classify everything again (the overrides go with it).
 *
 * The German check needs Lingua, which is left out of the Vercel deployment
 * (next.config.ts: its binary is over the function size limit). So the copy
 * is built by a local run of the app against the same database; the hosted
 * app only reads it and stores the overrides.
 */
import {
  EFFECTIVE_OVERRIDES, buildEffectiveRows, now as clockNow, resolveAppliedAt, summarizeEffective,
  type EffectiveOverride, type EffectiveSnapshot,
} from "@tracker/core";
import type { Prisma, PrismaClient } from "@tracker/db/client";
import { germanContentShare } from "@tracker/matching";

const CACHE_KEY = "effective";
/** "Written in German": most of the JD, not a German benefits block or page chrome on an English JD */
const GERMAN_SHARE = 0.5;

export const EFFECTIVE_LOCAL_ONLY =
  "The board is built once by the app on your computer (it needs the language model, too large for the hosted app). Open Overview there once.";

/** Thrown on Vercel when no stored copy exists yet. */
export class EffectiveNotBuiltError extends Error {
  constructor() {
    super(EFFECTIVE_LOCAL_ONLY);
    this.name = "EffectiveNotBuiltError";
  }
}

const isoSecond = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

async function classifyAll(prisma: PrismaClient): Promise<EffectiveSnapshot> {
  const rows = await prisma.application.findMany({
    select: {
      id: true, status: true, appliedAt: true, updatedAt: true, addedAt: true,
      events: { select: { step: true, at: true }, orderBy: [{ at: "asc" }, { id: "asc" }] },
      job: { select: { title: true, company: true, description: true } },
    },
  });
  const jobs = rows.map((r) => ({
    id: r.id, status: r.status, applied_at: r.appliedAt, updated_at: r.updatedAt, matched_at: r.addedAt,
    application_timeline: r.events.map((e) => ({ step: e.step, at: e.at })),
    title: r.job.title, company: r.job.company, description: r.job.description,
  }));
  return {
    rows: buildEffectiveRows(jobs, (d) => germanContentShare(d) > GERMAN_SHARE, resolveAppliedAt),
    overrides: {},
  };
}

function respond(snapshot: EffectiveSnapshot, computedAt: Date) {
  return { ...summarizeEffective(snapshot), computed_at: isoSecond(computedAt) };
}

let creating: Promise<{ snapshot: EffectiveSnapshot; computedAt: Date }> | null = null;

/** The stored copy; made on the first call (one build per instance at a time). */
async function loadOrCreate(prisma: PrismaClient) {
  const row = await prisma.statsCache.findUnique({ where: { key: CACHE_KEY } });
  if (row) return { snapshot: row.data as unknown as EffectiveSnapshot, computedAt: row.computedAt };
  if (process.env.VERCEL) throw new EffectiveNotBuiltError();
  if (creating) return creating;
  creating = (async () => {
    const snapshot = await classifyAll(prisma);
    const computedAt = clockNow();
    // Another instance may have stored one meanwhile: keep that one (its overrides)
    const saved = await prisma.statsCache.upsert({
      where: { key: CACHE_KEY },
      create: { key: CACHE_KEY, data: snapshot as unknown as Prisma.InputJsonValue, computedAt },
      update: {},
    });
    return { snapshot: saved.data as unknown as EffectiveSnapshot, computedAt: saved.computedAt };
  })();
  try {
    return await creating;
  } finally {
    creating = null;
  }
}

export async function getEffective(prisma: PrismaClient) {
  const { snapshot, computedAt } = await loadOrCreate(prisma);
  return respond(snapshot, computedAt);
}

export function parseOverride(value: unknown): EffectiveOverride | null | undefined {
  if (value === null) return null;
  return (EFFECTIVE_OVERRIDES as readonly unknown[]).includes(value) ? (value as EffectiveOverride) : undefined;
}

/**
 * Count / exclude one application by hand (null: back to what its JD says).
 * Returns null when the id is not an application on the board.
 */
export async function setEffectiveOverride(prisma: PrismaClient, id: string, value: EffectiveOverride | null) {
  await loadOrCreate(prisma);
  return prisma.$transaction(async (tx) => {
    // Row lock: two quick clicks must not drop each other's change
    await tx.$queryRaw`SELECT 1 FROM stats_cache WHERE key = ${CACHE_KEY} FOR UPDATE`;
    const row = await tx.statsCache.findUniqueOrThrow({ where: { key: CACHE_KEY } });
    const snapshot = row.data as unknown as EffectiveSnapshot;
    if (!snapshot.rows.some((r) => r.id === id)) return null;
    const overrides = { ...snapshot.overrides };
    if (value === null) delete overrides[id];
    else overrides[id] = value;
    const next: EffectiveSnapshot = { ...snapshot, overrides };
    await tx.statsCache.update({
      where: { key: CACHE_KEY },
      data: { data: next as unknown as Prisma.InputJsonValue },
    });
    return respond(next, row.computedAt);
  });
}
