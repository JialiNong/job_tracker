/**
 * Load apps/web/contract/fixture.json into a *test* database, through the same
 * transform as the real migration. The contract runner calls this as its
 * --seed-cmd before every write case.
 *
 *   DATABASE_URL=postgresql://.../tracker_test pnpm db contract:seed
 *
 * Refuses any database whose name does not end in "_test".
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { EJSON } from "bson";
import { PrismaClient } from "@prisma/client";
import { assertTestDatabaseUrl, seedTestDatabase, toMongoSource } from "../test-seed.js";
import type { MongoSource } from "../transform.js";

const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_FIXTURE = resolve(here, "../../../../apps/web/contract/fixture.json");

export function readFixture(path: string): MongoSource {
  const parsed = EJSON.parse(readFileSync(path, "utf8"), { relaxed: true }) as {
    collections: Partial<MongoSource>;
  };
  return toMongoSource(parsed.collections);
}

async function main() {
  const url = process.env.DATABASE_URL ?? "";
  const dbName = assertTestDatabaseUrl(url);
  const path = process.env.CONTRACT_FIXTURE || DEFAULT_FIXTURE;
  const prisma = new PrismaClient();
  try {
    const rows = await seedTestDatabase(prisma, url, readFixture(path));
    console.log(`seeded ${dbName}: ${Object.entries(rows).map(([k, v]) => `${k} ${v}`).join(", ")}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
