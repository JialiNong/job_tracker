/**
 * Find which ATS a company uses (and its board slug) for
 * config/ats_companies.json — the single shared watchlist.
 *
 *   pnpm pipeline discover-ats "Trade Republic" "Pitch" "Raycast" [--write] [--json]
 *   pnpm pipeline discover-ats --from-tracker [--limit 150] [--write] [--json]
 *   pnpm pipeline discover-ats --from-links [--write] [--json]
 *   pnpm pipeline discover-ats --revalidate
 *
 * Name lookup guesses slugs from the company name and probes every
 * provider; a hit needs at least one open role plus a matching board name
 * where the provider reports one. --from-links reads provider + slug from the
 * links of Tracker cards instead of guessing: the boards the daily run already
 * adds by itself; --write pins them in the file. --revalidate instead probes each
 * watchlist entry's own provider + slug and reports boards with zero open
 * roles as stale candidates (review before removing — an empty board is
 * not proof the slug is dead). Review hits before --write: a short slug
 * can belong to a different company with the same name.
 */
import { parseArgs } from "node:util";
import { requireEnv } from "./env.js";
import { prisma } from "@tracker/db/client";
import { trackerBoards } from "../ats-links.js";
import { PROVIDERS, readWatchlist, watchlistPath } from "../sources/ats.js";
import {
  discover,
  probeKnownBoards,
  revalidateBoards,
  trackerCompanyNames,
  writeWatchlist,
  type AtsHit,
} from "../discover-ats.js";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "from-tracker": { type: "boolean", default: false },
    "from-links": { type: "boolean", default: false },
    limit: { type: "string", default: "150" },
    write: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
    revalidate: { type: "boolean", default: false },
  },
});

const usage = (msg: string): never => {
  console.error(msg);
  console.error("Usage: pnpm pipeline discover-ats <company …> | --from-tracker [--limit N] | --from-links | --revalidate [--json]");
  process.exit(2);
};

const hitLine = (h: AtsHit) =>
  `${h.company.padEnd(40)} ${h.provider.padEnd(11)} ${h.slug.padEnd(28)} ` +
  `${String(h.openRoles).padStart(4)} open · ${String(h.germanyOrRemoteRoles).padStart(3)} DE/remote`;

const limit = Number.parseInt(values.limit!, 10);
if (!Number.isInteger(limit) || limit < 1) usage(`--limit must be a positive integer (got ${values.limit})`);
if (values.revalidate && (positionals.length || values["from-tracker"] || values.write)) {
  usage("--revalidate cannot be combined with company names, --from-tracker, or --write");
}
if (values["from-links"] && (positionals.length || values["from-tracker"] || values.revalidate)) {
  usage("--from-links cannot be combined with company names, --from-tracker, or --revalidate");
}
if (!values.revalidate && !values["from-tracker"] && !values["from-links"] && !positionals.length) {
  usage("give company names, --from-tracker, --from-links, or --revalidate");
}

try {
  if (values.revalidate) {
    const { checked, stale, failed } = await revalidateBoards();
    if (values.json) {
      console.log(JSON.stringify({ checked, stale, failed }, null, 2));
    } else {
      for (const s of stale) {
        console.log(`${s.company.padEnd(40)} ${s.provider.padEnd(11)} ${s.slug.padEnd(28)} stale — 0 open roles`);
      }
      for (const f of failed) {
        console.log(`${f.company.padEnd(40)} ${f.provider.padEnd(11)} ${f.slug.padEnd(28)} failed — ${f.error}`);
      }
      console.error(
        `\nRevalidated ${checked} board(s): ${stale.length} stale, ${failed.length} failed. ` +
          "Stale means no open roles right now, not proven dead — review before removing.",
      );
    }
  } else if (values["from-links"]) {
    requireEnv("DATABASE_URL");
    const { hits, failed } = await probeKnownBoards(await trackerBoards(prisma, await readWatchlist()));
    if (values.json) {
      console.log(JSON.stringify({ hits, failed }, null, 2));
    } else {
      for (const h of hits) console.log(hitLine(h));
      for (const f of failed) {
        console.log(`${f.company.padEnd(40)} ${f.provider.padEnd(11)} ${f.slug.padEnd(28)} failed — ${f.error}`);
      }
      console.error(`\n${hits.length + failed.length} board(s) in Tracker links are not in the watchlist file.`);
    }
    if (values.write) {
      console.error(`\nAdded ${await writeWatchlist(hits)} board(s) with DE/remote roles to ${watchlistPath()}`);
    }
  } else {
    const companies = [...positionals];
    if (values["from-tracker"]) {
      requireEnv("DATABASE_URL");
      const rows = await prisma.job.groupBy({
        by: ["company"],
        _count: { _all: true },
        where: { company: { not: "" }, application: { isNot: null } },
      });
      companies.push(...trackerCompanyNames(rows, limit));
    }
    if (!companies.length) usage("give company names or --from-tracker");

    console.error(`Probing ${companies.length} companies × ${Object.keys(PROVIDERS).length} providers…`);
    const hits = await discover(companies);
    if (values.json) {
      console.log(JSON.stringify(hits, null, 2));
    } else {
      for (const h of hits) console.log(hitLine(h));
      const found = new Set(hits.map((h) => h.company));
      const missing = companies.filter((c) => !found.has(c));
      if (missing.length) console.error(`\nNo public board found (${missing.length}): ${missing.join(", ")}`);
    }
    if (values.write) {
      console.error(`\nAdded ${await writeWatchlist(hits)} board(s) to ${watchlistPath()}`);
    }
  }
  process.exitCode = 0;
} finally {
  await prisma.$disconnect();
}
