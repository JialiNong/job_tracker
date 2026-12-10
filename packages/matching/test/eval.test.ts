/**
 * Unit tests for the pure eval helpers in src/eval.ts. No DB, no model
 * calls: rows are built by hand and re-scored with the real scoreJob.
 */
import { describe, expect, it } from "vitest";
import {
  APPLIED_STATUSES, MIN_DESC, NEGATIVE_STATUS, POSITIVE_STATUSES, bandOf, labelForStatus,
  mulberry32, pickSample, reportDecisions, reportUnapplied, rescoreRow, seededShuffle,
  thresholdLine, thresholdTable, usageTotals,
  type EvalRow,
} from "../src/index.js";

const longDesc = "x".repeat(MIN_DESC + 10);
const shortDesc = "too short";

function row(over: Partial<EvalRow> = {}): EvalRow {
  return {
    label: "positive",
    title: "Frontend Developer",
    company: "Acme",
    location: "Berlin",
    link: "https://example.com/jobs/1",
    status: "applied",
    recommended_by: null,
    notes: null,
    disqualification_reason: null,
    old_score: 8,
    score: 8,
    parts: ["role frontend +7.0"],
    labels: null,
    company_profile: null,
    company_fresh: false,
    ...over,
  };
}

describe("label mapping", () => {
  it("positive statuses are the six applied-like ones", () => {
    expect(POSITIVE_STATUSES).toEqual(["applied", "screening", "rejected", "interview", "prev_rejected", "closed_no_reply"]);
    for (const s of POSITIVE_STATUSES) expect(labelForStatus(s)).toBe("positive");
  });
  it("unsuitable is negative, everything else unlabelled", () => {
    expect(NEGATIVE_STATUS).toBe("unsuitable");
    expect(labelForStatus("unsuitable")).toBe("negative");
    expect(labelForStatus("pending")).toBeNull();
    expect(labelForStatus("closed")).toBeNull();
    expect(labelForStatus(null)).toBeNull();
  });
  it("applied statuses match the Python APPLICATION_QUERY list", () => {
    expect(APPLIED_STATUSES).toEqual(["applied", "screening", "rejected", "interview", "interview_cancelled", "offer"]);
  });
});

describe("seeded sampling", () => {
  it("mulberry32 is deterministic per seed and differs across seeds", () => {
    const a = mulberry32(7);
    const b = mulberry32(7);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
    expect(mulberry32(7)()).not.toBe(mulberry32(8)());
  });
  it("seededShuffle is deterministic, keeps every item, does not mutate", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    const shuffled = seededShuffle(items, mulberry32(7));
    expect([...shuffled].sort((x, y) => x - y)).toEqual(items);
    expect(seededShuffle(items, mulberry32(7))).toEqual(shuffled);
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("pickSample skips short descriptions and caps at n, tagged with the label", () => {
    const docs = [
      { id: 1, description: longDesc },
      { id: 2, description: shortDesc },
      { id: 3, description: longDesc },
      { id: 4, description: longDesc },
    ];
    const picked = pickSample(docs, 2, "negative", mulberry32(7));
    expect(picked).toHaveLength(2);
    expect(picked.every((d) => d.label === "negative")).toBe(true);
    expect(picked.every((d) => (d.description ?? "").length >= MIN_DESC)).toBe(true);
    expect(picked.every((d) => [1, 3, 4].includes(d.id))).toBe(true);
  });
  it("pickSample returns fewer than n when the pool is thin", () => {
    expect(pickSample([{ description: longDesc }], 5, "positive", mulberry32(7))).toHaveLength(1);
    expect(pickSample([{ description: shortDesc }], 5, "positive", mulberry32(7))).toHaveLength(0);
  });
});

describe("threshold tables", () => {
  const rows = [
    row({ label: "positive", old_score: 9, score: 8 }),
    row({ label: "positive", old_score: 6, score: null }), // null counts as not kept
    row({ label: "negative", old_score: 8, score: 7.5 }),
    row({ label: "negative", old_score: 5, score: 4 }),
    row({ label: "german_gate", old_score: null, score: 1 }), // excluded from the tables
  ];
  it("null scores count as not kept", () => {
    const line = thresholdLine(rows, "score", 7, "now");
    expect(line.keptPos).toBe(1);
    expect(line.keptNeg).toBe(1);
    expect(line.unsuitableShare).toBeCloseTo(0.5);
  });
  it("stored thresholds are 7/8/9, now thresholds 6/7/7.5/8", () => {
    const table = thresholdTable(rows);
    expect(table.map((l) => [l.name, l.threshold])).toEqual([
      ["stored", 7], ["stored", 8], ["stored", 9],
      ["now", 6], ["now", 7], ["now", 7.5], ["now", 8],
    ]);
    expect(table[1]).toMatchObject({ keptPos: 1, keptNeg: 1 }); // stored ≥8
    expect(table[5]).toMatchObject({ keptPos: 1, keptNeg: 1 }); // now ≥7.5
  });
});

describe("re-scoring saved rows", () => {
  it("a German-required label re-scores to the hard-fail score", () => {
    const rescored = rescoreRow(row({
      score: 9, parts: ["stale"],
      labels: { german_required: true, german_evidence: "Deutsch erforderlich" },
    }));
    expect(rescored.score).toBe(1);
    expect(rescored.parts).toEqual(["hard fail: german_required"]);
  });
  it("a passing label re-scores from the current weights", () => {
    const rescored = rescoreRow(row({
      score: null, parts: ["classification failed"],
      labels: { role_type: "frontend", stack_fit: "strong", seniority: "senior", backend_language_ask: "none" },
    }));
    // 7.0 frontend + 1.0 strong stack + 0.3 Berlin location
    expect(rescored.score).toBe(8.3);
  });
  it("a failed classification stays null", () => {
    expect(rescoreRow(row({ score: 5, labels: null })).score).toBeNull();
  });
});

describe("reports", () => {
  const rows = [
    row({ label: "positive", old_score: 9, score: 8.5, status: "applied" }),
    row({ label: "positive", old_score: 6, score: 5, status: "rejected", parts: ["hard fail: leadership"], labels: { hard_fail_evidence: "lead a team of 5" } }),
    row({ label: "negative", old_score: 8, score: 7.5, status: "unsuitable", notes: "agency spam" }),
    row({ label: "negative", old_score: 4, score: 3, status: "unsuitable" }),
    row({ label: "german_gate", old_score: null, score: 1, status: null, disqualification_reason: "Mandatory German: fliessend Deutsch", labels: { german_required: true, summary: "needs German" } }),
    row({ label: "german_gate", old_score: null, score: 8, status: null, disqualification_reason: "Mandatory German: Deutsch", labels: { german_required: false, summary: "English-only team" } }),
  ];
  it("reportDecisions counts the german re-check and lists the disagreement", () => {
    const text = reportDecisions(rows);
    expect(text).toContain("=== Tracker decisions: 2 applied, 2 unsuitable ===");
    expect(text).toContain("matcher also says German required for 1/2");
    expect(text).toContain("DISAGREE: Frontend Developer | Acme");
    expect(text).toContain("rule gate: Mandatory German: Deutsch");
    expect(text).toContain("matcher: English-only team");
    expect(text).toContain("Applied jobs the matcher marks German-required: 0");
    expect(text).toContain("Unsuitable jobs still scored ≥ 7");
    expect(text).toContain("her note: agency spam");
    expect(text).toContain("Applied jobs scored < 7");
    expect(text).toContain("evidence: lead a team of 5");
  });
  it("usageTotals counts job tokens everywhere, company tokens only when fresh", () => {
    const usage = usageTotals([
      row({ labels: { _usage: { input_tokens: 100, output_tokens: 20 } }, company_profile: { _usage: { input_tokens: 50, output_tokens: 5 } }, company_fresh: true }),
      row({ labels: { _usage: { input_tokens: 10, output_tokens: 2 } }, company_profile: { _usage: { input_tokens: 50, output_tokens: 5 } }, company_fresh: false }),
    ]);
    expect(usage).toEqual({ jobIn: 110, jobOut: 22, companyIn: 50, companyOut: 5 });
  });
  it("bandOf puts null in error and 6 / 7 on the right side of the bands", () => {
    expect(bandOf(null)).toBe("error");
    expect(bandOf(5.9)).toBe("<6");
    expect(bandOf(6)).toBe("6–6.9");
    expect(bandOf(6.9)).toBe("6–6.9");
    expect(bandOf(7)).toBe("≥7");
  });
  it("reportUnapplied bands the judged rows and surfaces pending ≥ 7", () => {
    const text = reportUnapplied([
      row({ label: "unapplied", status: "pending", score: 8 }),
      row({ label: "unapplied", status: "pending", score: 6.5 }),
      row({ label: "unapplied", status: "closed", score: 4 }),
      row({ label: "unapplied", status: "pending", score: null }),
      row({ label: "unapplied", status: "pending", score: 0, parts: ["description unusable"] }),
    ]);
    expect(text).toContain("=== 5 Tracker jobs she did not apply to ===");
    expect(text).toContain("API errors (not scored): 1");
    expect(text).toContain("No usable JD (cannot judge): 1");
    expect(text).toContain("Judged: 3");
    expect(text).toContain("Pending (undecided) jobs scoring ≥ 7 — maybe worth a look:");
    expect(text).toContain("https://example.com/jobs/1");
  });
});
