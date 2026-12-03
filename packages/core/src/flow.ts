/**
 * Overview flow charts: the Sankey (one current path per application:
 * Applied → Interview → furthest round → where that round stands) and
 * applications per ISO week by platform. classifyFlowSink and the weekly
 * counts are ports of src/web/flow.py, checked against rule_cases.json; the
 * round-grouped Sankey is TypeScript-only.
 */
import { now as clockNow } from "./clock.js";
import {
  CANCELLED_TIMELINE_STEP, SCREENING_TIMELINE_STEPS, hydrateTimeline, resolveAppliedAt, type TrackerJob,
} from "./status.js";
import { formatBerlinDate, toInstant } from "./time.js";

const PLATFORM_KEYS = ["linkedin", "indeed", "other"] as const;
type Platform = (typeof PLATFORM_KEYS)[number];

const INTERVIEW_RANK: Record<string, number> = {
  interview_invite: 0, interview_1: 1, interview_2: 2, interview_3: 3, interview_final: 4,
};
const REJECTED_AT = ["rejected_invite", "rejected_1", "rejected_2", "rejected_later", "rejected_later"];
const IN_PROGRESS: Record<string, [string, string]> = { // [past, upcoming]
  interview_invite: ["awaiting", "awaiting"],
  interview_1: ["round_1", "round_1_upcoming"],
  interview_2: ["round_2", "round_2_upcoming"],
  interview_3: ["later", "later_upcoming"],
  interview_final: ["later", "later_upcoming"],
};
const COL1_SINKS = new Set(["waiting", "rejected", "screening"]);

/**
 * Interview jobs are grouped by the furthest round they reached (column 2),
 * then split by where that round stands (column 3). An invite with no round
 * yet counts as Round 1.
 */
const STAGES = [
  { n: 1, label: "Round 1", short: "R1" },
  { n: 2, label: "Round 2", short: "R2" },
  { n: 3, label: "Round 3+", short: "R3+" },
] as const;
const OUTCOMES = [
  { key: "waiting", label: "Waiting", tone: "interview" },
  { key: "upcoming", label: "Upcoming", tone: "interview" },
  { key: "cancelled", label: "Cancelled", tone: "cancelled" },
  { key: "rejected", label: "Rejected", tone: "rejected" },
] as const;
const SINK_STAGE: Record<string, [number, string]> = {
  awaiting: [1, "upcoming"], round_1_upcoming: [1, "upcoming"], round_1: [1, "waiting"],
  rejected_invite: [1, "rejected"], rejected_1: [1, "rejected"],
  round_2_upcoming: [2, "upcoming"], round_2: [2, "waiting"], rejected_2: [2, "rejected"],
  later_upcoming: [3, "upcoming"], later: [3, "waiting"], rejected_later: [3, "rejected"],
  cancelled: [1, "cancelled"], // round taken from the furthest step on the track
};
const stageOfRank = (rank: number) => (rank >= 3 ? 3 : rank === 2 ? 2 : 1);

export interface SankeyNodeMeta {
  id: string;
  label: string;
  column: number;
  tone: string;
  /** Longer name for captions (the drawn label leans on the column for context). */
  full?: string;
  /** Label for narrow charts. */
  short?: string;
}

export const SANKEY_NODES: SankeyNodeMeta[] = [
  { id: "applied", label: "Applied", column: 0, tone: "applied" },
  { id: "interview", label: "Interview", column: 1, tone: "interview" },
  { id: "screening", label: "Screening", column: 1, tone: "screening" },
  { id: "waiting", label: "Waiting", column: 1, tone: "waiting" },
  { id: "rejected", label: "Rejected", column: 1, tone: "rejected" },
  ...STAGES.map((st) => ({
    id: `stage_${st.n}`, label: st.label, short: st.short, full: `Reached ${st.label.toLowerCase()}`, column: 2, tone: "interview",
  })),
  ...STAGES.flatMap((st) => OUTCOMES.map((o) => ({
    id: `stage_${st.n}_${o.key}`, label: o.label, full: `${st.label}: ${o.label.toLowerCase()}`, column: 3, tone: o.tone,
  }))),
  { id: "offer", label: "Offer", column: 3, tone: "offer" },
];

export function platformBucket(source: unknown): Platform {
  const key = String(source ?? "").trim().toLowerCase();
  return key === "linkedin" || key === "indeed" ? key : "other";
}

/** "YYYY-MM-DD" of the Monday (Berlin calendar) of the week containing `at`. */
export function weekMonday(at: Date | string | null | undefined): string | null {
  const instant = toInstant(at);
  if (!instant) return null;
  const [y, m, d] = formatBerlinDate(instant).split("-").map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** The track after the latest Reapplied (a reapply restarts it). */
function eventsAfterReapply(job: TrackerJob) {
  const events = hydrateTimeline(job).filter((e) => e?.step).map((e) => ({ step: e.step, at: e.at ?? null }));
  const last = events.map((e) => e.step).lastIndexOf("reapplied");
  if (last < 0) return events;
  const rest = events.slice(last + 1);
  return rest.length ? rest : [{ step: "applied", at: null }];
}

/** Where one application sits now. A round dated in the future is "upcoming". */
export function classifyFlowSink(job: TrackerJob, now: Date = clockNow()): string {
  const events = eventsAfterReapply(job);
  let last = events.length ? events[events.length - 1]!.step : "applied";
  const steps = events.map((e) => e.step);
  const ranks = steps.filter((s) => s in INTERVIEW_RANK).map((s) => INTERVIEW_RANK[s]!);
  // A backfilled Screening must not hide an invite / round already on the track
  if (SCREENING_TIMELINE_STEPS.includes(last) && ranks.length) {
    last = events.filter((e) => e.step in INTERVIEW_RANK)
      .reduce((best, e) => (INTERVIEW_RANK[e.step]! > INTERVIEW_RANK[best.step]! ? e : best)).step;
  }
  const hasOffer = last === "offer" || steps.includes("offer");
  if (hasOffer && last !== "rejected") return "offer";
  if (last === CANCELLED_TIMELINE_STEP) return "cancelled";
  if (last === "rejected") return ranks.length ? REJECTED_AT[Math.max(...ranks)]! : "rejected";
  if (last in INTERVIEW_RANK) {
    const event = [...events].reverse().find((e) => e.step === last);
    const at = toInstant(event?.at ?? null);
    return IN_PROGRESS[last]![at && at > now ? 1 : 0]!;
  }
  if (SCREENING_TIMELINE_STEPS.includes(last)) return "screening";
  return "waiting";
}

/** Furthest interview rank on the current track (after the latest Reapplied), or -1. */
function maxInterviewRank(job: TrackerJob): number {
  return eventsAfterReapply(job).reduce((best, e) => Math.max(best, INTERVIEW_RANK[e.step] ?? -1), -1);
}

/**
 * [round column node, outcome column node] for an interview job. The round is
 * the furthest one on the track, so a reschedule (a new Invite after a
 * cancelled Round 2) stays under Round 2; the outcome comes from the sink.
 */
function interviewPath(job: TrackerJob, sink: string): [string, string] {
  const mapped = SINK_STAGE[sink];
  const stage = `stage_${Math.max(mapped?.[0] ?? 1, stageOfRank(maxInterviewRank(job)))}`;
  if (sink === "offer") return [stage, "offer"];
  if (!mapped) throw new Error(`Sankey: no round mapping for sink "${sink}"`);
  return [stage, `${stage}_${mapped[1]}`];
}

export function buildSankey(jobs: TrackerJob[], now: Date = clockNow()) {
  const links = new Map<string, number>();
  const counts = new Map<string, number>([["applied", jobs.length]]);
  const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const job of jobs) {
    const sink = classifyFlowSink(job, now);
    if (COL1_SINKS.has(sink)) {
      bump(counts, sink);
      bump(links, `applied>${sink}`);
      continue;
    }
    const [stage, outcome] = interviewPath(job, sink);
    for (const id of ["interview", stage, outcome]) bump(counts, id);
    bump(links, "applied>interview");
    bump(links, `interview>${stage}`);
    bump(links, `${stage}>${outcome}`);
  }
  let nodes = SANKEY_NODES
    .map((meta) => ({ ...meta, value: counts.get(meta.id) ?? 0 }))
    .filter((n) => n.value > 0 || n.id === "applied");
  if (!jobs.length) nodes = [{ ...SANKEY_NODES[0]!, value: 0 }];
  return {
    total: jobs.length,
    nodes,
    links: [...links].map(([k, value]) => {
      const [source, target] = k.split(">") as [string, string];
      return { source, target, value };
    }),
  };
}

/**
 * Applications per week (Monday start, Berlin), stacked by platform: one for
 * the first apply date plus one per Reapplied step. Empty weeks between the
 * first apply and this week are included.
 */
export function buildWeeklyByPlatform(jobs: TrackerJob[], today: Date = clockNow()) {
  const buckets = new Map<string, Record<Platform, number>>();
  const add = (week: string | null, platform: Platform) => {
    if (!week) return;
    const b = buckets.get(week) ?? { linkedin: 0, indeed: 0, other: 0 };
    b[platform] += 1;
    buckets.set(week, b);
  };
  for (const job of jobs) {
    const platform = platformBucket(job.source);
    add(weekMonday(resolveAppliedAt(job)), platform);
    for (const e of Array.isArray(job.application_timeline) ? job.application_timeline : []) {
      if (e?.step === "reapplied") add(weekMonday(e.at ?? null), platform);
    }
  }
  const totals = { linkedin: 0, indeed: 0, other: 0 };
  if (!buckets.size) return { weeks: [], totals: { ...totals, total: 0 } };

  const start = [...buckets.keys()].sort()[0]!;
  let end = weekMonday(today) ?? start;
  if (end < start) end = start;
  const weeks = [];
  for (let cursor = start; cursor <= end;) {
    const b = buckets.get(cursor) ?? { linkedin: 0, indeed: 0, other: 0 };
    weeks.push({ week_start: cursor, ...b, total: b.linkedin + b.indeed + b.other });
    for (const k of PLATFORM_KEYS) totals[k] += b[k];
    const next = new Date(`${cursor}T00:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 7);
    cursor = next.toISOString().slice(0, 10);
  }
  return { weeks, totals: { ...totals, total: totals.linkedin + totals.indeed + totals.other } };
}
