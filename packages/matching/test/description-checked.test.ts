/**
 * evaluate() with descriptionChecked: Run AI on a Tracker card gates the JD
 * itself (a pasted JD, an inferred title), so evaluate must not stop it again
 * as "incomplete", only as empty or non-English.
 */
import { describe, expect, it } from "vitest";
import { type LlmClient, evaluate, modelSettings } from "../src/index.js";

const LABELS = {
  description_usable: true, hard_fail: false, hard_fail_kind: "none", hard_fail_evidence: "", german_required: false,
  german_evidence: "", role_type: "frontend", stack_fit: "strong", seniority: "mid", backend_language_ask: "none",
  ai_product_work: false, english_team: "true", stack: "React", stack_matched: ["React"], stack_missing: [],
  summary: "Fake summary", watch_outs: "none",
};

function fakeClient() {
  let calls = 0;
  const client = {
    responses: {
      create: async () => {
        calls += 1;
        return { output_text: JSON.stringify(LABELS), usage: { input_tokens: 1, output_tokens: 1 } };
      },
    },
  } as unknown as LlmClient;
  return { client, calls: () => calls };
}

// Long enough to be non-empty, too short (< 280 chars) to pass the "complete" check
const SHORT_JD = "We are hiring a frontend engineer to build our customer dashboard with React and TypeScript in a small team.";
const deps = (client: LlmClient, descriptionChecked?: boolean) => ({
  client, cv: "Frontend developer, React and TypeScript.", rules: "Prefer product companies.",
  settings: modelSettings({}), companyCache: null, descriptionChecked,
});
const job = { title: "Frontend Engineer", company: "", location: "Berlin", description: SHORT_JD };

describe("evaluate descriptionChecked", () => {
  it("stops a short JD by default without calling the model", async () => {
    const { client, calls } = fakeClient();
    const out = await evaluate(job, deps(client));
    expect(out.parts).toEqual(["description unusable"]);
    expect(calls()).toBe(0);
  });

  it("classifies a short JD the caller already checked", async () => {
    const { client, calls } = fakeClient();
    const out = await evaluate(job, deps(client, true));
    expect(out.labels).not.toBeNull();
    expect(calls()).toBeGreaterThan(0);
  });

  it("still stops an empty JD the caller marked as checked", async () => {
    const { client, calls } = fakeClient();
    const out = await evaluate({ ...job, description: "hi" }, deps(client, true));
    expect(out.parts).toEqual(["empty description"]);
    expect(calls()).toBe(0);
  });
});
