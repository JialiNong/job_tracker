/** Overview / Stacks rules against the Python answers in tests/contract/rule_cases.json. */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildSankey, buildStackStats, buildWeeklyByPlatform, classifyFlowSink, formatBerlin, isGermanyOrRemote,
  normalizeAppliedLocation, reappliedCount, resolveAppliedAt, toInstant,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const cases = JSON.parse(readFileSync(resolve(here, "../../../tests/contract/rule_cases.json"), "utf8"));

describe("applied location", () => {
  it.each<[string, string, boolean]>(cases.applied_locations.map((c: any) => [c.raw, c.name, c.germany_or_remote]))(
    "%j -> %s", (raw, name, onChart) => {
      expect(normalizeAppliedLocation(raw)).toBe(name);
      expect(isGermanyOrRemote(raw)).toBe(onChart);
    },
  );
});

describe("flow", () => {
  const now = toInstant(cases.flow.now)!;
  it.each<[number, any]>(cases.flow.jobs.map((c: any, i: number) => [i, c]))("job %i", (_i, c) => {
    expect(classifyFlowSink(c.input, now)).toBe(c.sink);
    const applied = resolveAppliedAt(c.input);
    expect(applied ? formatBerlin(applied) : null).toBe(c.applied_at ? formatBerlin(toInstant(c.applied_at)) : null);
    expect(reappliedCount(c.input)).toBe(c.reapplied);
  });
  it("sankey totals stay consistent on the contract jobs", () => {
    const sankey = buildSankey(cases.flow.jobs.map((c: any) => c.input), now);
    const value = (id: string) => sankey.nodes.find((n) => n.id === id)?.value ?? 0;
    const into = (id: string) => sankey.links.filter((l) => l.target === id).reduce((s, l) => s + l.value, 0);
    const outOf = (id: string) => sankey.links.filter((l) => l.source === id).reduce((s, l) => s + l.value, 0);
    expect(value("applied")).toBe(cases.flow.jobs.length);
    for (const n of sankey.nodes) {
      if (n.column > 0) expect(into(n.id)).toBe(n.value);
      if (outOf(n.id)) expect(outOf(n.id)).toBe(n.value);
    }
  });
  it("weekly", () => expect(buildWeeklyByPlatform(cases.flow.jobs.map((c: any) => c.input), now)).toEqual(cases.flow.weekly));
});

describe("sankey groups interviews by furthest round", () => {
  const now = toInstant("2026-11-13T12:00:00")!;
  const job = (...steps: [string, string][]) => ({
    applied_at: "2026-10-01T10:00:00", status: "applied", source: "linkedin",
    application_timeline: [{ step: "applied", at: "2026-10-01T10:00:00" }, ...steps.map(([step, at]) => ({ step, at }))],
  });
  const r1Rejected = () => job(["interview_invite", "2026-10-03T09:00:00"], ["interview_1", "2026-10-06T09:00:00"], ["rejected", "2026-10-09T09:00:00"]);
  const jobs = [
    ...Array.from({ length: 7 }, r1Rejected),
    job(["interview_invite", "2026-11-10T09:00:00"]),
    job(["interview_1", "2026-10-06T09:00:00"], ["interview_2", "2026-10-12T09:00:00"], ["rejected", "2026-10-15T09:00:00"]),
    job(["interview_1", "2026-10-06T09:00:00"], ["interview_2", "2026-11-11T09:00:00"]),
    job(["interview_1", "2026-10-06T09:00:00"], ["interview_2", "2026-11-08T09:00:00"], ["interview_cancelled", "2026-11-09T09:00:00"]),
    job(["interview_1", "2026-10-06T09:00:00"], ["interview_2", "2026-10-20T09:00:00"], ["interview_final", "2026-10-28T09:00:00"], ["offer", "2026-11-02T09:00:00"]),
    job(),
  ];
  const sankey = buildSankey(jobs, now);
  const value = (id: string) => sankey.nodes.find((n) => n.id === id)?.value;
  const link = (s: string, t: string) => sankey.links.find((l) => l.source === s && l.target === t)?.value;

  it("counts each round once, then splits by outcome", () => {
    expect(value("interview")).toBe(12);
    expect(value("stage_1")).toBe(8);
    expect(value("stage_2")).toBe(3);
    expect(value("stage_3")).toBe(1);
    expect(link("stage_1", "stage_1_rejected")).toBe(7);
    expect(link("stage_1", "stage_1_upcoming")).toBe(1);
    expect(link("stage_2", "stage_2_rejected")).toBe(1);
    expect(link("stage_2", "stage_2_waiting")).toBe(1);
    expect(link("stage_2", "stage_2_cancelled")).toBe(1);
    expect(link("stage_3", "offer")).toBe(1);
    expect(link("applied", "waiting")).toBe(1);
  });

  it("drops empty outcome nodes", () => {
    expect(value("stage_1_waiting")).toBeUndefined();
    expect(value("stage_3_rejected")).toBeUndefined();
  });

  it("names outcomes with their round for captions", () => {
    expect(sankey.nodes.find((n) => n.id === "stage_2_rejected")).toMatchObject({ label: "Rejected", full: "Round 2: rejected", column: 3 });
    expect(sankey.nodes.find((n) => n.id === "stage_2")).toMatchObject({ label: "Round 2", full: "Reached round 2", column: 2 });
  });

  it("keeps a rescheduled job under its furthest round", () => {
    const rescheduled = job(
      ["interview_1", "2026-10-06T09:00:00"], ["interview_2", "2026-10-12T09:00:00"],
      ["interview_cancelled", "2026-10-13T09:00:00"], ["interview_invite", "2026-11-01T09:00:00"],
    );
    const s = buildSankey([rescheduled], now);
    expect(s.links).toContainEqual({ source: "interview", target: "stage_2", value: 1 });
    expect(s.links).toContainEqual({ source: "stage_2", target: "stage_2_upcoming", value: 1 });
  });
});

describe("stacks", () => {
  it("matches build_stack_stats", () => {
    expect(buildStackStats(cases.stacks.jobs, toInstant(cases.stacks.now)!)).toEqual(cases.stacks.output);
  });
});
