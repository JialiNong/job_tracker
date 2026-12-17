import { describe, expect, it } from "vitest";
import { buildSankey } from "@tracker/core";
import {
  appliedLevel, hasActivity, heatmapWeeks, layoutSankey, pctLabel, type DayStats, type SankeyData,
} from "@/lib/tracker/overview";

const day = (date: string, patch: Partial<DayStats> = {}): DayStats => ({
  date, title_clicked: 0, german_filtered: 0, ai_matched: 0, applied: 0, agent_unmatched: 0, ...patch,
});

describe("heatmap helpers", () => {
  it("counts any non-zero pipeline number as activity", () => {
    expect(hasActivity(day("2026-11-23"))).toBe(false);
    expect(hasActivity(day("2026-11-23", { german_filtered: 1 }))).toBe(true);
    expect(hasActivity(day("2026-11-23", { title_clicked: 4 }))).toBe(true);
  });

  it("buckets colour by quarter of the day with the most applications", () => {
    expect(appliedLevel(0, 8)).toBe(0);
    expect(appliedLevel(2, 8)).toBe(1);
    expect(appliedLevel(4, 8)).toBe(2);
    expect(appliedLevel(6, 8)).toBe(3);
    expect(appliedLevel(8, 8)).toBe(4);
  });

  it("builds week columns covering the range", () => {
    const weeks = heatmapWeeks([day("2026-11-23"), day("2026-11-24")]);
    expect(weeks.length).toBeGreaterThan(0);
    const dates = weeks.flatMap((w) => w.cells.map((c) => c.date));
    expect(dates).toContain("2026-11-23");
    expect(dates).toContain("2026-11-24");
  });
});

describe("pctLabel", () => {
  it("shows a tenth under 10%, else a whole percent", () => {
    expect(pctLabel(0, 0)).toBe("0%");
    expect(pctLabel(1, 20)).toBe("5.0%");
    expect(pctLabel(5, 10)).toBe("50%");
  });
});

describe("sankey layout with round columns", () => {
  const now = new Date("2026-11-13T12:00:00Z");
  const job = (...steps: [string, string][]) => ({
    applied_at: "2026-10-01T10:00:00", status: "applied", source: "linkedin",
    application_timeline: [{ step: "applied", at: "2026-10-01T10:00:00" }, ...steps.map(([step, at]) => ({ step, at }))],
  });
  const r1 = ["interview_1", "2026-10-06T09:00:00"] as [string, string];
  const r2 = ["interview_2", "2026-10-12T09:00:00"] as [string, string];
  const rej = ["rejected", "2026-10-20T09:00:00"] as [string, string];
  const sankey = buildSankey([
    ...Array.from({ length: 7 }, () => job(r1, rej)),
    job(["interview_invite", "2026-11-10T09:00:00"]),
    job(r1, r2, rej),
    job(r1, ["interview_2", "2026-11-11T09:00:00"]),
    job(r1, r2, ["interview_cancelled", "2026-10-13T09:00:00"]),
    job(r1, r2, ["interview_final", "2026-10-28T09:00:00"], ["offer", "2026-11-02T09:00:00"]),
    ...Array.from({ length: 120 }, () => job()),
    ...Array.from({ length: 60 }, () => job(rej)),
    ...Array.from({ length: 6 }, () => job(["screening", "2026-10-09T09:00:00"])),
  ] as never, now) as SankeyData;

  it.each([[340, 220], [900, 268]])("fits %ix%i without overlaps", (width, height) => {
    const { nodes, links } = layoutSankey(sankey, width, height);
    expect(new Set(nodes.map((n) => n.column))).toEqual(new Set([0, 1, 2, 3]));
    for (const n of nodes) {
      expect(n.y).toBeGreaterThanOrEqual(10 - 1e-6);
      expect(n.y + n.h).toBeLessThanOrEqual(height - 10 + 1e-6);
      expect(n.x + n.w).toBeLessThanOrEqual(width);
    }
    for (const col of [0, 1, 2, 3]) {
      const list = nodes.filter((n) => n.column === col).sort((a, b) => a.y - b.y);
      list.slice(1).forEach((n, i) => expect(n.y).toBeGreaterThanOrEqual(list[i]!.y + list[i]!.h - 1e-6));
    }
    expect(links.length).toBe(sankey.links.length);
  });

  it("keeps each round's outcomes together, in round order", () => {
    const { nodes } = layoutSankey(sankey, 900, 268);
    const outcomes = nodes.filter((n) => n.column === 3 && n.id !== "offer").map((n) => n.id.slice(0, 7));
    expect(outcomes).toEqual([...outcomes].sort());
    const r1Ids = nodes.filter((n) => n.id.startsWith("stage_1_"));
    const r2Top = Math.min(...nodes.filter((n) => n.id.startsWith("stage_2_")).map((n) => n.y));
    expect(Math.max(...r1Ids.map((n) => n.y + n.h))).toBeLessThan(r2Top);
  });

  it("shrinks the outcome column to fit when every outcome is filled", () => {
    const future = (step: string) => [step, "2026-11-20T09:00:00"] as [string, string];
    const cancel = ["interview_cancelled", "2026-10-30T09:00:00"] as [string, string];
    const r3 = ["interview_3", "2026-10-25T09:00:00"] as [string, string];
    const full = buildSankey([
      job(r1), job(future("interview_1")), job(r1, cancel), job(r1, rej),
      job(r1, r2), job(r1, future("interview_2")), job(r1, r2, cancel), job(r1, r2, rej),
      job(r1, r2, r3), job(r1, r2, future("interview_3")), job(r1, r2, r3, cancel), job(r1, r2, r3, ["rejected", "2026-11-01T09:00:00"]),
      job(r1, r2, r3, ["offer", "2026-11-01T09:00:00"]),
      ...Array.from({ length: 80 }, () => job()),
    ] as never, now) as SankeyData;
    const { nodes } = layoutSankey(full, 340, 220);
    expect(nodes.filter((n) => n.column === 3)).toHaveLength(13);
    for (const n of nodes) expect(n.y + n.h).toBeLessThanOrEqual(210 + 1e-6);
  });

    it("uses short round labels when columns are narrow", () => {
    expect(layoutSankey(sankey, 340, 220).gapX).toBeLessThan(80);
    expect(layoutSankey(sankey, 900, 268).gapX).toBeGreaterThanOrEqual(80);
  });
});
