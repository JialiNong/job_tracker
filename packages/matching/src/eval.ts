/**
 * Matcher evaluation against Jiali's own Tracker decisions — the pure,
 * I/O-free half of the eval CLI (src/cli/eval-matcher.ts). Port of the
 * legacy Python tool scripts/tools/eval_matcher.py (being removed with the
 * legacy-Python cleanup); the behaviour below mirrors it, including its
 * snake_case results rows so --from-results can re-score files the Python
 * tool wrote.
 *
 * Labels come from Application.status:
 *   positive = she applied (applied / screening / rejected / interview /
 *     prev_rejected / closed_no_reply)
 *   negative = she marked it unsuitable
 * A third set re-checks jobs the current German rule gate rejected.
 *
 * Sampling note: the seeded shuffle here is mulberry32, not Python's
 * Mersenne Twister, so the same --seed picks a different sample than the
 * Python tool did. Within this tool the sample is reproducible for a given
 * seed and candidate set.
 */
import { scoreJob, type Labels } from "./score.js";

/** Minimum description length (chars) for the pos / neg / german samples. Not applied to --unapplied. */
export const MIN_DESC = 500;

/**
 * Positive statuses, as a mutable tuple so it stays assignable to Prisma's
 * `ApplicationStatus[]` in `status: { in: [...] }` (a readonly tuple or a
 * plain string[] would not be).
 */
export const POSITIVE_STATUSES: ["applied", "screening", "rejected", "interview", "prev_rejected", "closed_no_reply"] = [
  "applied", "screening", "rejected", "interview", "prev_rejected", "closed_no_reply",
];

/** The one negative status (literal type, so it stays assignable to Prisma's ApplicationStatus in `in: [...]`). */
export const NEGATIVE_STATUS = "unsuitable" as const;

/** Statuses that count as an application (Python APPLICATION_QUERY): appliedAt set, or one of these, or any timeline event. */
export const APPLIED_STATUSES: ["applied", "screening", "rejected", "interview", "interview_cancelled", "offer"] = [
  "applied", "screening", "rejected", "interview", "interview_cancelled", "offer",
];

export type EvalLabel = "positive" | "negative" | "german_gate" | "unapplied";

/** "positive" / "negative" for a labelled status, null for anything unlabelled (e.g. pending). */
export function labelForStatus(status: string | null | undefined): "positive" | "negative" | null {
  if (!status) return null;
  if ((POSITIVE_STATUSES as readonly string[]).includes(status)) return "positive";
  if (status === NEGATIVE_STATUS) return "negative";
  return null;
}

/** Small seeded PRNG (mulberry32). One instance is shared across the pos / neg / german picks, like Python's single Random. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fisher–Yates shuffle driven by rng; returns a new array, input untouched. */
export function seededShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

export interface SampleCandidate {
  description?: string | null;
}

/**
 * Shuffle the candidates, then take the first n whose description is at
 * least MIN_DESC chars, tagged with the label — the Python pick() order.
 */
export function pickSample<T extends SampleCandidate>(docs: readonly T[], n: number, label: EvalLabel, rng: () => number): (T & { label: EvalLabel })[] {
  const out: (T & { label: EvalLabel })[] = [];
  for (const d of seededShuffle(docs, rng)) {
    if (out.length >= n) break;
    if ((d.description ?? "").length < MIN_DESC) continue;
    out.push({ ...d, label });
  }
  return out;
}

/** One saved results row (snake_case, same shape the Python tool wrote). */
export interface EvalRow {
  label: EvalLabel;
  title: string | null;
  company: string | null;
  location: string | null;
  link: string | null;
  status: string | null;
  recommended_by: string | null;
  notes: string | null;
  disqualification_reason: string | null;
  old_score: number | null;
  score: number | null;
  parts: string[];
  labels: Record<string, unknown> | null;
  company_profile: Record<string, unknown> | null;
  company_fresh: boolean;
}

export interface ThresholdLine {
  name: string;
  threshold: number;
  keptPos: number;
  keptNeg: number;
  totalPos: number;
  totalNeg: number;
  /** Unsuitable share among the jobs kept at this threshold. */
  unsuitableShare: number;
}

/**
 * One threshold-table line: how many applied / unsuitable jobs reach the
 * Tracker at this threshold. A null score counts as not kept.
 */
export function thresholdLine(rows: readonly EvalRow[], key: "old_score" | "score", threshold: number, name: string): ThresholdLine {
  const lab = rows.filter((r) => r.label === "positive" || r.label === "negative");
  const pos = lab.filter((r) => r.label === "positive");
  const neg = lab.filter((r) => r.label === "negative");
  const kept = (r: EvalRow) => r[key] !== null && r[key]! >= threshold;
  const keptPos = pos.filter(kept).length;
  const keptNeg = neg.filter(kept).length;
  return {
    name,
    threshold,
    keptPos,
    keptNeg,
    totalPos: pos.length,
    totalNeg: neg.length,
    unsuitableShare: keptPos + keptNeg ? keptNeg / (keptPos + keptNeg) : 0,
  };
}

/** Stored-vs-now threshold tables (7/8/9 stored; 6/7/7.5/8 now), as in the Python report. */
export function thresholdTable(rows: readonly EvalRow[]): ThresholdLine[] {
  return [
    ...[7, 8, 9].map((t) => thresholdLine(rows, "old_score", t, "stored")),
    ...[6, 7, 7.5, 8].map((t) => thresholdLine(rows, "score", t, "now")),
  ];
}

const fmtScore = (score: number | null) => (score === null ? "None" : score.toFixed(1)).padStart(4);
const pct = (n: number) => `${Math.round(n * 100)}%`;
const trunc = (s: string, n: number) => s.slice(0, n);
const usageOf = (meta: Record<string, unknown> | null | undefined) => {
  const u = (meta?.["_usage"] ?? {}) as { input_tokens?: unknown; output_tokens?: unknown };
  return {
    input: typeof u.input_tokens === "number" ? u.input_tokens : 0,
    output: typeof u.output_tokens === "number" ? u.output_tokens : 0,
  };
};

/** Token totals: job layer over all rows; company layer for new lookups only. */
export function usageTotals(rows: readonly EvalRow[]) {
  let jobIn = 0;
  let jobOut = 0;
  let companyIn = 0;
  let companyOut = 0;
  for (const r of rows) {
    const job = usageOf(r.labels);
    jobIn += job.input;
    jobOut += job.output;
    if (r.company_fresh) {
      const company = usageOf(r.company_profile);
      companyIn += company.input;
      companyOut += company.output;
    }
  }
  return { jobIn, jobOut, companyIn, companyOut };
}

/** The decisions report: threshold tables, German-gate re-check, worst misses. */
export function reportDecisions(rows: readonly EvalRow[]): string {
  const lines: string[] = [];
  const lab = rows.filter((r) => r.label === "positive" || r.label === "negative");
  const pos = lab.filter((r) => r.label === "positive");
  const neg = lab.filter((r) => r.label === "negative");
  lines.push(`\n=== Tracker decisions: ${pos.length} applied, ${neg.length} unsuitable ===`);
  lines.push("How many of each would reach the Tracker, and the unsuitable share among them:");
  for (const line of thresholdTable(rows)) {
    lines.push(
      `  ${line.name.padEnd(10)} ≥${String(line.threshold).padEnd(4)} applied kept ${String(line.keptPos).padStart(3)}/${line.totalPos}`
      + `  unsuitable kept ${String(line.keptNeg).padStart(3)}/${line.totalNeg}  unsuitable share ${pct(line.unsuitableShare)}`,
    );
  }

  const ger = rows.filter((r) => r.label === "german_gate");
  if (ger.length) {
    const agree = ger.filter((r) => r.labels?.["german_required"]).length;
    lines.push(`\n=== German rule gate re-check: matcher also says German required for ${agree}/${ger.length} ===`);
    for (const r of ger) {
      const lb = r.labels ?? {};
      if (!lb["german_required"]) {
        lines.push(`  DISAGREE: ${r.title} | ${r.company}`);
        lines.push(`     rule gate: ${trunc(r.disqualification_reason ?? "", 160)}`);
        lines.push(`     matcher: ${trunc(typeof lb["summary"] === "string" ? lb["summary"] : "", 200)}`);
      }
    }
  }

  const falselyGerman = pos.filter((r) => r.labels?.["german_required"]);
  lines.push(`\nApplied jobs the matcher marks German-required: ${falselyGerman.length}`);
  for (const r of falselyGerman) {
    lines.push(`  ${r.title} | ${r.company} | ${trunc(typeof r.labels?.["german_evidence"] === "string" ? (r.labels["german_evidence"] as string) : "", 160)}`);
  }

  lines.push("\n=== Unsuitable jobs still scored ≥ 7 ===");
  for (const r of [...neg].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    if ((r.score ?? 0) >= 7) {
      lines.push(`  ${fmtScore(r.score)} | ${r.title} | ${r.company} | ${r.parts.join(", ")}`);
      if (r.notes) lines.push(`       her note: ${trunc(r.notes, 160)}`);
    }
  }
  lines.push("\n=== Applied jobs scored < 7 ===");
  for (const r of [...pos].sort((a, b) => (a.score ?? 0) - (b.score ?? 0))) {
    if ((r.score ?? 0) < 7) {
      lines.push(`  ${fmtScore(r.score)} | ${r.title} | ${r.company} | ${r.parts.join(", ")}`);
      const evidence = r.labels?.["hard_fail_evidence"];
      if (typeof evidence === "string" && evidence) lines.push(`       evidence: ${trunc(evidence, 160)}`);
    }
  }

  const usage = usageTotals(rows);
  lines.push(
    `\nTokens — job layer: ${usage.jobIn} in / ${usage.jobOut} out over ${rows.length} jobs; `
    + `company layer (new lookups only): ${usage.companyIn} in / ${usage.companyOut} out`,
  );
  return lines.join("\n");
}

/** Score band for the unapplied report (null = API error, not scored). */
export function bandOf(score: number | null): "error" | "<6" | "6–6.9" | "≥7" {
  if (score === null) return "error";
  if (score < 6) return "<6";
  if (score < 7) return "6–6.9";
  return "≥7";
}

/** The --unapplied report: score bands, by-status breakdown, pending jobs worth a look. */
export function reportUnapplied(rows: readonly EvalRow[]): string {
  const lines: string[] = [];
  const band = (r: EvalRow) => bandOf(r.score);
  const errors = rows.filter((r) => r.score === null);
  const noJd = rows.filter((r) => r.parts.includes("description unusable"));
  const judged = rows.filter((r) => !errors.includes(r) && !noJd.includes(r));
  lines.push(`\n=== ${rows.length} Tracker jobs she did not apply to ===`);
  lines.push(`API errors (not scored): ${errors.length}`);
  lines.push(`No usable JD (cannot judge): ${noJd.length}`);
  lines.push(`Judged: ${judged.length}`);
  if (!judged.length) return lines.join("\n");
  for (const b of ["<6", "6–6.9", "≥7"] as const) {
    const n = judged.filter((r) => band(r) === b).length;
    if (n) lines.push(`  ${b.padEnd(6)} ${String(n).padStart(4)}  (${pct(n / judged.length)})`);
  }

  lines.push("\nBy her status (judged jobs):");
  const statuses = [...new Set(judged.map((r) => r.status))].sort(
    (a, b) => judged.filter((r) => r.status === b).length - judged.filter((r) => r.status === a).length,
  );
  for (const st of statuses) {
    const group = judged.filter((r) => r.status === st);
    const cells = (["<6", "6–6.9", "≥7"] as const)
      .map((b) => `${b} ${String(group.filter((r) => band(r) === b).length).padStart(3)}`).join("  ");
    lines.push(`  ${String(st).padEnd(20)} ${String(group.length).padStart(4)} | ${cells}`);
  }

  const reasons = new Map<string, number>();
  for (const r of judged) {
    if ((r.score ?? 0) < 6) {
      const reason = r.parts.find((p) => p.startsWith("hard fail")) ?? "low score (no hard fail)";
      reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
    }
  }
  lines.push("\nWhy below 6:");
  for (const [k, n] of [...reasons.entries()].sort((a, b) => b[1] - a[1])) {
    lines.push(`  ${String(n).padStart(4)}  ${k}`);
  }

  lines.push("\nPending (undecided) jobs scoring ≥ 7 — maybe worth a look:");
  for (const r of [...judged].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    if (r.status === "pending" && (r.score ?? 0) >= 7) {
      lines.push(`  ${fmtScore(r.score)} | ${r.title} | ${r.company} | ${r.link ?? ""}`);
    }
  }
  return lines.join("\n");
}

/**
 * Re-score one saved row with the current weights (no API calls):
 * score_job(row, row.labels, row.company_profile), as --from-results does.
 */
export function rescoreRow(row: EvalRow): EvalRow {
  const labels = (row.labels ?? null) as Labels | null;
  const company = (row.company_profile ?? null) as Record<string, unknown> | null;
  const { score, parts } = scoreJob({ company: row.company, location: row.location }, labels, company);
  return { ...row, score, parts };
}

export function rescoreRows(rows: readonly EvalRow[]): EvalRow[] {
  return rows.map(rescoreRow);
}
