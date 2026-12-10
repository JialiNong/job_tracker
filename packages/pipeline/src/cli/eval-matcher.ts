/**
 * Check the matcher against Jiali's own Tracker decisions (port of
 * scripts/tools/eval_matcher.py). "old" is the score stored on each card by
 * the matcher that produced it; "now" re-runs the current TypeScript
 * matcher on the same jobs.
 *
 * Read-only on Postgres: only findMany reads. Company lookups are cached
 * in evals/results/company_cache.json (NOT the company_profiles table), so
 * a run writes zero production data. Results go to evals/results/.
 *
 *   pnpm --filter @tracker/pipeline eval                    # 40 pos, 40 neg, 25 German
 *   pnpm --filter @tracker/pipeline eval -- --pos 10 --neg 10 --german 5
 *   pnpm --filter @tracker/pipeline eval -- --job-model gpt-5.5
 *   pnpm --filter @tracker/pipeline eval -- --unapplied [--limit 100]
 *   pnpm --filter @tracker/pipeline eval -- --from-results evals/results/decisions_20261210_120000.json
 *
 * Lives in @tracker/pipeline (not @tracker/matching): the matcher package
 * may only use @tracker/core, while this CLI reads Postgres and drives the
 * matcher — the same split as packages/pipeline/src/cli/match.ts.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { config } from "dotenv";
import { prisma, type Prisma } from "@tracker/db/client";
import { companyKey } from "@tracker/core";
import {
  APPLIED_STATUSES, MIN_DESC, NEGATIVE_STATUS, POSITIVE_STATUSES, labelForStatus, mulberry32,
  pickSample, reportDecisions, reportUnapplied, rescoreRows, seededShuffle,
  type EvalLabel, type EvalRow,
  evaluate,
  type CompanyCache, OutOfCreditsError, classifyJob, createOpenAiClient, modelSettings,
  scoreJob,
} from "@tracker/matching";

const root = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
for (const file of [".env", "apps/web/.env.local"]) {
  const path = join(root, file);
  if (existsSync(path)) config({ path });
}
const RESULTS_DIR = join(root, "evals", "results");
const CACHE_PATH = join(RESULTS_DIR, "company_cache.json");

const { values } = parseArgs({
  options: {
    pos: { type: "string" },
    neg: { type: "string" },
    german: { type: "string" },
    seed: { type: "string" },
    workers: { type: "string" },
    "job-model": { type: "string" },
    "company-model": { type: "string" },
    "from-results": { type: "string" },
    unapplied: { type: "boolean", default: false },
    limit: { type: "string" },
  },
});
const int = (v: string | undefined, fallback: number) => {
  const n = v === undefined ? Number.NaN : Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
};
const nPos = int(values.pos, 40);
const nNeg = int(values.neg, 40);
const nGerman = int(values.german, 25);
const seed = int(values.seed, 7);
const workers = Math.max(1, int(values.workers, 6));
const limit = values.limit ? int(values.limit, 0) || undefined : undefined;

function requireEnv(name: string): string {
  const value = (process.env[name] ?? "").trim();
  if (!value) {
    console.error(`${name} is not set`);
    process.exit(2);
  }
  return value;
}

/** The CV (docs/user_profile.md) and rules (docs/matching_rules.md), same lookup as the pipeline. */
async function loadMatchingDocs(env: NodeJS.ProcessEnv = process.env) {
  const docPath = (name: string, envPath: string | undefined): string | null => {
    if (envPath) return isAbsolute(envPath) ? envPath : resolve(envPath);
    let dir = process.cwd();
    for (;;) {
      const candidate = join(dir, "docs", name);
      if (existsSync(candidate)) return candidate;
      const parent = dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  };
  const readDoc = async (name: string, envPath: string | undefined): Promise<string> => {
    const path = docPath(name, envPath);
    if (!path) return "";
    try {
      return await readFile(path, "utf8");
    } catch {
      return "";
    }
  };
  const [cv, rules] = await Promise.all([
    readDoc("user_profile.md", env.MATCH_PROFILE_PATH),
    readDoc("matching_rules.md", env.MATCH_RULES_PATH),
  ]);
  return { cv, rules };
}

interface SampleJob {
  title: string;
  company: string;
  location: string;
  description: string;
  link: string;
  status: string | null;
  recommendedBy: string | null;
  notes: string;
  disqualificationReason: string | null;
  oldScore: number | null;
}

const JOB_SELECT = {
  title: true, company: true, location: true, description: true, link: true,
  currentAnalysis: { select: { matchScore: true, disqualificationReason: true } },
} satisfies Prisma.JobSelect;

function toSampleJob(job: {
  title: string; company: string; location: string; description: string; link: string;
  currentAnalysis: { matchScore: number | null; disqualificationReason: string | null } | null;
}, app: { status: string; recommendedBy: string | null; notes: string } | null): SampleJob {
  return {
    title: job.title,
    company: job.company,
    location: job.location,
    description: job.description,
    link: job.link,
    status: app?.status ?? null,
    recommendedBy: app?.recommendedBy ?? null,
    notes: app?.notes ?? "",
    disqualificationReason: job.currentAnalysis?.disqualificationReason ?? null,
    oldScore: job.currentAnalysis?.matchScore ?? null,
  };
}

/** Labelled sample: pos / neg from applications, german from the rule gate. One rng, like Python's single Random. */
async function buildSample(nPos: number, nNeg: number, nGerman: number, seed: number): Promise<(SampleJob & { label: EvalLabel })[]> {
  const rng = mulberry32(seed);
  const labelled = await prisma.application.findMany({
    where: { status: { in: [...POSITIVE_STATUSES, NEGATIVE_STATUS] } },
    select: {
      status: true, recommendedBy: true, notes: true,
      job: { select: JOB_SELECT },
    },
  });
  const byLabel = (label: EvalLabel) =>
    labelled.filter((a) => labelForStatus(a.status) === label).map((a) => toSampleJob(a.job, a));
  const sample = [
    ...pickSample(byLabel("positive"), nPos, "positive", rng),
    ...pickSample(byLabel("negative"), nNeg, "negative", rng),
  ];
  const germanJobs = await prisma.job.findMany({
    // The optional 1-1 currentAnalysis relation: `is` keeps only jobs whose latest analysis says german.
    where: { currentAnalysis: { is: { matchGate: "german" } } },
    select: JOB_SELECT,
  });
  for (const d of seededShuffle(germanJobs, rng)) {
    if (sample.filter((s) => s.label === "german_gate").length >= nGerman) break;
    if ((d.description ?? "").length < MIN_DESC) continue;
    sample.push({ ...toSampleJob(d, null), label: "german_gate" });
  }
  // Python shuffles the german candidates with the same rng before taking
  // the first nGerman with a long enough description; pickSample does the
  // same for pos / neg above, so the german loop above mirrors it by hand.
  return sample;
}

/** --unapplied: Tracker cards never applied to (no appliedAt, no applied status, no timeline events), newest first. No MIN_DESC filter. */
async function buildUnapplied(limit?: number): Promise<(SampleJob & { label: EvalLabel })[]> {
  const rows = await prisma.application.findMany({
    where: {
      appliedAt: null,
      status: { notIn: APPLIED_STATUSES },
      events: { none: {} },
    },
    orderBy: { addedAt: "desc" },
    take: limit,
    select: {
      status: true, recommendedBy: true, notes: true,
      job: { select: JOB_SELECT },
    },
  });
  return rows.map((a) => ({ ...toSampleJob(a.job, a), label: "unapplied" as const }));
}

/** Run fn over items with at most `workers` in flight, results in input order. Stops starting new work once `stopped()` is set; the first worker error is rethrown after all workers settle. */
async function runPool<T, R>(items: readonly T[], workers: number, fn: (item: T) => Promise<R>, stopped: () => boolean): Promise<R[]> {
  const out: R[] = new Array(items.length);
  const errors: unknown[] = [];
  let next = 0;
  const run = async () => {
    while (!stopped()) {
      const i = next++;
      if (i >= items.length) return;
      try {
        out[i] = await fn(items[i]!);
      } catch (err) {
        errors.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, run));
  if (errors.length) throw errors[0];
  return out;
}

function stamp(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function main(): Promise<void> {
  mkdirSync(RESULTS_DIR, { recursive: true });

  if (values["from-results"]) {
    const rows = JSON.parse(readFileSync(values["from-results"], "utf8")) as EvalRow[];
    const rescored = rescoreRows(rows);
    console.log(rescored.length && rescored[0]!.label === "unapplied" ? reportUnapplied(rescored) : reportDecisions(rescored));
    return;
  }

  requireEnv("DATABASE_URL");
  const apiKey = requireEnv("OPENAI_API_KEY");
  const settings = modelSettings();
  if (values["job-model"]) settings.jobModel = values["job-model"];
  if (values["company-model"]) settings.companyModel = values["company-model"];
  console.log(`Job model: ${settings.jobModel} · company model: ${settings.companyModel} · reasoning: ${settings.reasoningEffort}`);

  const cache: Record<string, unknown> = existsSync(CACHE_PATH)
    ? JSON.parse(readFileSync(CACHE_PATH, "utf8")) as Record<string, unknown>
    : {};
  const cachedBefore = new Set(Object.keys(cache));
  const jsonCache: CompanyCache = {
    get: async (key) => (cache[key] as never) ?? null,
    set: async (key, profile) => { cache[key] = profile; },
  };

  const sample = values.unapplied ? await buildUnapplied(limit) : await buildSample(nPos, nNeg, nGerman, seed);
  console.log(`Sample: ${sample.length} jobs`);
  const { cv, rules } = await loadMatchingDocs();
  if (!cv) {
    console.error("docs/user_profile.md is empty or missing");
    process.exit(2);
  }

  const client = await createOpenAiClient(apiKey);
  let outOfCredits = false;
  const log = (line: string) => console.log(line);
  const runOne = async (job: SampleJob & { label: EvalLabel }) => {
    const input = { title: job.title, company: job.company, location: job.location, description: job.description };
    if (job.label === "german_gate") {
      // German-gate rows are scored via classifyJob + scoreJob only, no company layer.
      const labels = await classifyJob(client, input, cv, rules, settings, log);
      return { labels, company: null, ...scoreJob(input, labels) };
    }
    return evaluate(input, { client, cv, rules, settings, companyCache: jsonCache, log });
  };

  let scored: { labels: Record<string, unknown> | null; company: Record<string, unknown> | null; score: number | null; parts: string[] }[];
  try {
    scored = await runPool(sample, workers, async (job) => {
      try {
        const res = await runOne(job);
        console.log(`  ${(res.score === null ? "None" : res.score.toFixed(1)).padStart(5)} (${job.label}) ${job.title} | ${job.company}`);
        return res;
      } catch (err) {
        // OutOfCreditsError: stop starting new jobs; in-flight calls finish.
        if (err instanceof OutOfCreditsError) outOfCredits = true;
        throw err;
      }
    }, () => outOfCredits);
  } catch (err) {
    if (err instanceof OutOfCreditsError) {
      console.error(`Stopped: ${err.message}`);
      process.exit(1);
    }
    throw err;
  } finally {
    await prisma.$disconnect();
  }

  const rows: EvalRow[] = sample.map((job, i) => {
    const res = scored[i]!;
    const key = companyKey(job.company);
    return {
      label: job.label,
      title: job.title,
      company: job.company,
      location: job.location,
      link: job.link,
      status: job.status,
      recommended_by: job.recommendedBy,
      notes: job.notes,
      disqualification_reason: job.disqualificationReason,
      old_score: job.oldScore,
      score: res.score,
      parts: res.parts,
      labels: res.labels,
      company_profile: res.company,
      company_fresh: Boolean(res.company) && !cachedBefore.has(key),
    };
  });

  writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 1), "utf8");
  const prefix = values.unapplied ? "unapplied" : "decisions";
  const out = join(RESULTS_DIR, `${prefix}_${stamp()}.json`);
  writeFileSync(out, JSON.stringify(rows, null, 1), "utf8");
  console.log(values.unapplied ? reportUnapplied(rows) : reportDecisions(rows));
  console.log(`\nSaved ${out}`);
}

await main();
