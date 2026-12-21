import { describe, expect, it } from "vitest";
import {
  buildEffectiveRows, classifyApplication, summarizeEffective,
  type EffectiveRow, type EffectiveSource,
} from "../src/effective.js";

const notGerman = () => false;

describe("classifyApplication", () => {
  it("drops a JD whose backend names no Node.js", () => {
    const r = classifyApplication({ title: "Full Stack Engineer", description: "React frontend, Python, Django backend" }, notGerman);
    expect(r.reason).toBe("non_node");
    expect(r.backend).toEqual(["Python", "Django"]);
  });

  it("keeps a JD that names Node.js next to another backend", () => {
    expect(classifyApplication({ title: "Full Stack Engineer", description: "Node.js, Python" }, notGerman).reason).toBeNull();
  });

  it("counts Next.js / Nuxt as Node", () => {
    expect(classifyApplication({ title: "Product Engineer", description: "Next.js and Java, Spring Boot" }, notGerman).reason).toBeNull();
  });

  it("keeps a frontend role whatever the company's backend", () => {
    expect(classifyApplication({ title: "Senior Frontend Engineer", description: "Our backend is Django" }, notGerman).reason).toBeNull();
    // A full-stack title with a frontend focus is still full-stack
    expect(classifyApplication({ title: "Fullstack Engineer, Frontend Focus", description: "Python" }, notGerman).reason).toBe("non_node");
  });

  it("keeps a JD that names no backend", () => {
    expect(classifyApplication({ title: "Product Engineer", description: "React and TypeScript" }, notGerman).reason).toBeNull();
  });

  it("drops a German JD before reading its stack", () => {
    const r = classifyApplication({ title: "Entwickler", description: "Wir suchen… Node.js" }, () => true);
    expect(r.reason).toBe("german");
  });

  it("does not call an empty JD German", () => {
    let asked = false;
    classifyApplication({ title: "x", description: "  " }, () => { asked = true; return true; });
    expect(asked).toBe(false);
  });
});

describe("buildEffectiveRows", () => {
  const job = (over: Partial<EffectiveSource>): EffectiveSource => ({
    id: "a", company: "Acme GmbH", title: "Engineer", description: "React", status: "applied",
    applied_at: "2026-10-01T10:00:00Z", application_timeline: [], ...over,
  });

  it("keeps applications only and keys companies without legal suffixes", () => {
    const rows = buildEffectiveRows(
      [job({ id: "a" }), job({ id: "b", status: "pending", applied_at: null }), job({ id: "c", company: "acme" })],
      notGerman, (j) => (j.applied_at ? new Date(j.applied_at as string) : null),
    );
    expect(rows.map((r) => r.id)).toEqual(["a", "c"]);
    expect(rows.map((r) => r.company_key)).toEqual(["acme", "acme"]);
  });

  it("counts reapplied steps", () => {
    const rows = buildEffectiveRows(
      [job({ application_timeline: [{ step: "applied", at: "x" }, { step: "reapplied", at: "y" }] })],
      notGerman, () => null,
    );
    expect(rows[0]!.reapplied).toBe(1);
  });
});

const row = (id: string, key: string, reason: EffectiveRow["reason"] = null, extra: Partial<EffectiveRow> = {}): EffectiveRow => ({
  id, company: key, title: `role ${id}`, applied_at: `2026-10-${id.padStart(2, "0")}T00:00:00Z`,
  company_key: key, reason, backend: [], reapplied: 0, ...extra,
});

describe("summarizeEffective", () => {
  const rows = [
    row("1", "a"), row("2", "a"), row("3", "a"), // one company, three applications
    row("4", "b", "german"),
    row("5", "c", "non_node"),
    row("6", "d", null, { reapplied: 1 }),
    row("7", "", null), row("8", "", null), // no company: each counts alone
  ];

  it("adds up to the total", () => {
    const s = summarizeEffective({ rows, overrides: {} });
    expect(s.total).toBe(9);
    expect(s.effective).toBe(4); // a, d, and the two without a company
    expect(s.removed).toEqual({ german: 1, non_node: 1, manual: 0, same_company: 3 });
    const { german, non_node, manual, same_company } = s.removed;
    expect(s.effective + german + non_node + manual + same_company).toBe(s.total);
    expect(s.same_company).toHaveLength(1);
    expect(s.same_company[0]).toMatchObject({ applications: 3, removed: 2 });
    expect(s.reapplied).toBe(1);
  });

  it("applies hand overrides", () => {
    const s = summarizeEffective({ rows, overrides: { 4: "count", 7: "exclude", 1: "exclude" } });
    expect(s.removed).toEqual({ german: 0, non_node: 1, manual: 2, same_company: 2 });
    expect(s.effective).toBe(4); // a (2 left), b now counts, d, 8
    expect(s.german[0]).toMatchObject({ id: "4", counted: true, override: "count" });
    expect(s.manual.map((i) => i.id).sort()).toEqual(["1", "7"]);
    expect(s.counted.find((i) => i.id === "4")?.override).toBe("count");
  });

  it("removes a hand-excluded row once, not under its JD reason too", () => {
    const s = summarizeEffective({ rows, overrides: { 5: "exclude" } });
    expect(s.removed.non_node).toBe(0);
    expect(s.removed.manual).toBe(1);
    expect(s.non_node[0]).toMatchObject({ id: "5", counted: false, override: "exclude" });
  });

  it("lists newest first", () => {
    const s = summarizeEffective({ rows, overrides: {} });
    expect(s.counted[0]!.id).toBe("8");
  });
});
