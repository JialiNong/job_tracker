/**
 * Reset a *test* database to a fixture, through the same transform as the
 * real migration. Used by `pnpm db contract:seed` (apps/web/contract) and the
 * browser e2e suite (apps/web/e2e), which calls it in-process before every test.
 *
 * Refuses any database whose name does not end in "_test".
 */
import type { PrismaClient } from "@prisma/client";
import { replaceAll } from "./load.js";
import { transform, type MongoSource } from "./transform.js";

export type { MongoSource } from "./transform.js";

export const MONGO_COLLECTIONS = [
  "jobs", "matched_jobs", "timeout_jobs", "scraper_stats", "company_profiles", "stats_cache",
] as const;

/** The database name of a Postgres URL, or throws unless it ends in "_test". */
export function assertTestDatabaseUrl(url: string): string {
  let dbName = "";
  try {
    dbName = new URL(url).pathname.replace(/^\//, "");
  } catch {
    // fall through: an unparsable URL is refused below
  }
  if (!dbName.endsWith("_test")) {
    throw new Error(`refusing to use database "${dbName}": its name must end in _test`);
  }
  return dbName;
}

/** Fill in missing collections so a partial fixture is a full MongoSource. */
export function toMongoSource(collections: Partial<MongoSource>): MongoSource {
  const source = {} as MongoSource;
  for (const name of MONGO_COLLECTIONS) source[name] = collections[name] ?? [];
  return source;
}

/** Replace every table with the fixture's rows. Returns rows written per table. */
export async function seedTestDatabase(
  prisma: PrismaClient,
  url: string,
  collections: Partial<MongoSource>,
): Promise<Record<string, number>> {
  assertTestDatabaseUrl(url);
  const { rows, report } = transform(toMongoSource(collections));
  await replaceAll(prisma, rows);
  // Postgres-only table (no Mongo collection). Clear leftover e2e banner rows
  // here, not in replaceAll, so from-mongo does not wipe live agent-push history.
  await prisma.agentPushRun.deleteMany();
  return report.rows;
}
