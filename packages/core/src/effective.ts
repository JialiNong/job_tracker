/**
 * Effective applications (Overview board under the pipeline rail): every
 * application, minus
 * - JDs written in German,
 * - JDs whose backend names only non-Node languages or frameworks (Python,
 *   Java, Go, PHP…). Pure frontend titles and JDs that name no backend stay,
 * - repeat applications to the same company (each company counts once;
 *   recruiting platforms included, they are one company too).
 *
 * The JD reading happens once (classifyApplication) and is stored; the
 * counts and lists are rebuilt from the stored rows plus the manual
 * overrides (summarizeEffective), which is cheap.
 */
import { companyKey } from "./company-key.js";
import { isApplication, type TrackerJob } from "./status.js";
import { techStackFromText } from "./tech-stack.js";

export type EffectiveReason = "german" | "non_node";
/** count: always counts, whatever the JD says. exclude: never counts. */
export type EffectiveOverride = "count" | "exclude";
export const EFFECTIVE_OVERRIDES: readonly EffectiveOverride[] = ["count", "exclude"];

export interface EffectiveRow {
  id: string;
  company: string;
  title: string;
  applied_at: string | null;
  /** companyKey(company); "" when the card has no company (then it counts alone) */
  company_key: string;
  reason: EffectiveReason | null;
  /** Backend the JD names (techStackFromText labels) */
  backend: string[];
  /** Reapplied steps: each one is another application to the same posting */
  reapplied: number;
}

export interface EffectiveSnapshot {
  rows: EffectiveRow[];
  overrides: Record<string, EffectiveOverride>;
}

// Node.js itself and the frameworks that run on it (Next.js / Nuxt are in the frontend table)
const NODE_BACKEND = new Set(["Node.js", "NestJS", "Express", "Fastify"]);
const NODE_FRONTEND = new Set(["Next.js", "Nuxt"]);
// A frontend role: the company's backend language does not matter
const FRONTEND_TITLE = /front[\s-]?end|angular|react|\bweb engineer\b/i;
const FULLSTACK_TITLE = /full[\s-]?stack/i;

export interface ClassifyInput {
  title: string | null;
  description: string | null;
}

/** Why one application does not count, read from its JD (null: it counts). */
export function classifyApplication(
  job: ClassifyInput,
  isGerman: (description: string) => boolean,
): { reason: EffectiveReason | null; backend: string[] } {
  const title = job.title ?? "";
  const description = job.description ?? "";
  const stack = techStackFromText(`${title}\n${description}`);
  const backend = stack.backend;
  if (description.trim() && isGerman(description)) return { reason: "german", backend };
  const node = backend.some((b) => NODE_BACKEND.has(b)) || stack.frontend.some((f) => NODE_FRONTEND.has(f));
  const nonNode = backend.some((b) => !NODE_BACKEND.has(b));
  const frontendRole = FRONTEND_TITLE.test(title) && !FULLSTACK_TITLE.test(title);
  return { reason: nonNode && !node && !frontendRole ? "non_node" : null, backend };
}

export interface EffectiveSource extends TrackerJob, ClassifyInput {
  id: string;
  company: string | null;
}

/** The stored rows: every application, classified once. */
export function buildEffectiveRows(
  jobs: EffectiveSource[],
  isGerman: (description: string) => boolean,
  appliedAt: (job: EffectiveSource) => Date | null,
): EffectiveRow[] {
  return jobs.filter(isApplication).map((job) => {
    const { reason, backend } = classifyApplication(job, isGerman);
    const at = appliedAt(job);
    return {
      id: job.id,
      company: job.company ?? "",
      title: job.title ?? "",
      applied_at: at ? at.toISOString() : null,
      company_key: companyKey(job.company),
      reason,
      backend,
      reapplied: (job.application_timeline ?? []).filter((e) => e?.step === "reapplied").length,
    };
  });
}

export interface EffectiveItem {
  id: string;
  company: string;
  title: string;
  applied_at: string | null;
  backend: string[];
  reason: EffectiveReason | null;
  override: EffectiveOverride | null;
  counted: boolean;
}

export interface EffectiveCompany {
  company: string;
  applications: number;
  removed: number;
  /** Counted applications to this company, oldest first */
  items: EffectiveItem[];
}

export interface EffectiveSummary {
  total: number;
  effective: number;
  removed: { german: number; non_node: number; manual: number; same_company: number };
  /** Reapplications folded into "same company" */
  reapplied: number;
  /** Auto-detected German JDs (counted ones carry override "count") */
  german: EffectiveItem[];
  /** Auto-detected non-Node backends (as above) */
  non_node: EffectiveItem[];
  /** Excluded by hand, though the JD alone would count */
  manual: EffectiveItem[];
  /** Companies applied to more than once (counted applications only) */
  same_company: EffectiveCompany[];
  /** One row per counted application, newest first */
  counted: EffectiveItem[];
}

const byAppliedDesc = (a: EffectiveItem, b: EffectiveItem) =>
  (b.applied_at ?? "").localeCompare(a.applied_at ?? "") || a.id.localeCompare(b.id);

export function summarizeEffective(snapshot: EffectiveSnapshot): EffectiveSummary {
  const weight = (r: EffectiveRow) => 1 + r.reapplied;
  const removed = { german: 0, non_node: 0, manual: 0, same_company: 0 };
  const german: EffectiveItem[] = [];
  const nonNode: EffectiveItem[] = [];
  const manual: EffectiveItem[] = [];
  const counted: EffectiveItem[] = [];
  const groups = new Map<string, { rows: EffectiveRow[]; items: EffectiveItem[] }>();
  let total = 0;
  let reapplied = 0;

  for (const row of snapshot.rows) {
    total += weight(row);
    const override = snapshot.overrides[row.id] ?? null;
    const isCounted = override === "count" || (override !== "exclude" && row.reason === null);
    const item: EffectiveItem = {
      id: row.id, company: row.company, title: row.title, applied_at: row.applied_at,
      backend: row.backend, reason: row.reason, override, counted: isCounted,
    };
    if (row.reason === "german") german.push(item);
    else if (row.reason === "non_node") nonNode.push(item);
    else if (override === "exclude") manual.push(item);

    if (!isCounted) {
      // A hand exclusion wins over the JD reason, so each row is removed once
      if (override === "exclude") removed.manual += weight(row);
      else removed[row.reason!] += weight(row);
      continue;
    }
    counted.push(item);
    reapplied += row.reapplied;
    const key = row.company_key || `#${row.id}`;
    const group = groups.get(key) ?? { rows: [], items: [] };
    group.rows.push(row);
    group.items.push(item);
    groups.set(key, group);
  }

  const sameCompany: EffectiveCompany[] = [];
  for (const group of groups.values()) {
    const applications = group.rows.reduce((n, r) => n + weight(r), 0);
    removed.same_company += applications - 1;
    if (group.rows.length > 1) {
      const items = [...group.items].sort((a, b) => -byAppliedDesc(a, b));
      sameCompany.push({ company: items[0]!.company, applications, removed: applications - 1, items });
    }
  }
  sameCompany.sort((a, b) => b.applications - a.applications || a.company.localeCompare(b.company));

  return {
    total,
    effective: groups.size,
    removed,
    reapplied,
    german: german.sort(byAppliedDesc),
    non_node: nonNode.sort(byAppliedDesc),
    manual: manual.sort(byAppliedDesc),
    same_company: sameCompany,
    counted: counted.sort(byAppliedDesc),
  };
}
