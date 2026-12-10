import { describe, expect, it } from "vitest";
import { type LlmClient, OutOfCreditsError, normalizeTailoring, tailorCv, tailorModel } from "../src/index.js";

const ANSWER = {
  focus: "React-heavy frontend in B2B SaaS",
  must_haves: [
    { requirement: "3+ years React", coverage: "strong", evidence: "Zhuanzhuan, Freelance" },
    { requirement: "GraphQL", coverage: "missing", evidence: "Not on the CV" },
    { requirement: "", coverage: "strong", evidence: "dropped: no requirement" },
  ],
  summary: { text: "Frontend engineer with 7 years in React and Vue.", why: "Leads with React" },
  roles: [
    { role: "Full-Stack Engineer - IMERO", angle: "B2B SaaS", lead_bullets: [{ text: "Built X", reworded: false, why: "" }], move_down: ["Refactored"] },
    { role: "Frontend Engineer - Freelance", angle: "React admin", lead_bullets: [], move_down: [] },
    { role: "Senior Frontend Engineer - Zhuanzhuan", angle: "Scale", lead_bullets: [], move_down: [] },
    { role: "Frontend Engineer - Yuandong", angle: "too old", lead_bullets: [], move_down: [] },
  ],
  business_angle: "Name B2B SaaS in the summary",
  gaps: [{ gap: "GraphQL", suggestion: "Mention REST APIs; prepare to talk about it" }],
  other_tips: ["a", "b", "c", "d"],
};

function fakeClient(answer: string | Error) {
  const seen: Record<string, unknown>[] = [];
  const client = {
    responses: {
      create: async (params: Record<string, unknown>) => {
        seen.push(params);
        if (answer instanceof Error) throw answer;
        return { output_text: answer };
      },
    },
  } as unknown as LlmClient;
  return { client, seen };
}

const INPUT = {
  title: "Frontend Engineer", company: "Acme", description: "<p>We need React and GraphQL.</p>",
  business: { business: "Shop software", product_type: "b2b_saas", vertical: "retail" },
};

describe("tailorCv", () => {
  it("sends the CV, the plain JD and the business, and caps the answer to three roles", async () => {
    const { client, seen } = fakeClient(JSON.stringify(ANSWER));
    const { tailoring, model } = await tailorCv(client, INPUT, "MY CV", {});
    expect(model).toBe("gpt-5.4-mini");
    const input = String(seen[0]!.input);
    expect(input).toContain("MY CV");
    expect(input).toContain("We need React and GraphQL.");
    expect(input).not.toContain("<p>");
    expect(input).toContain("type: b2b_saas");
    expect(seen[0]!.reasoning).toEqual({ effort: "medium" });
    expect(tailoring.roles.map((r) => r.role)).toHaveLength(3);
    expect(tailoring.must_haves).toHaveLength(2);
    expect(tailoring.other_tips).toHaveLength(3);
  });

  it("leaves the business line out when there is no profile", async () => {
    const { client, seen } = fakeClient(JSON.stringify(ANSWER));
    await tailorCv(client, { ...INPUT, business: null }, "CV", {});
    expect(String(seen[0]!.input)).not.toContain("Company business");
  });

  it("names out-of-credits and bad answers", async () => {
    await expect(tailorCv(fakeClient(new Error("429 insufficient_quota")).client, INPUT, "CV", {})).rejects.toBeInstanceOf(OutOfCreditsError);
    await expect(tailorCv(fakeClient("not json").client, INPUT, "CV", {})).rejects.toThrow("did not answer in JSON");
    await expect(tailorCv(fakeClient("{}").client, INPUT, "CV", {})).rejects.toThrow("empty");
  });

  it("uses CV_TAILOR_MODEL / CV_TAILOR_REASONING when set", () => {
    expect(tailorModel({ CV_TAILOR_MODEL: "gpt-5.4", CV_TAILOR_REASONING: "high" })).toEqual({ model: "gpt-5.4", effort: "high" });
    expect(tailorModel({ MATCH_JOB_MODEL: "gpt-5.2" }).model).toBe("gpt-5.2");
  });
});

describe("normalizeTailoring", () => {
  it("fills missing fields and maps an unknown coverage to partial", () => {
    const out = normalizeTailoring({ summary: { text: "S" }, must_haves: [{ requirement: "R", coverage: "great" }] });
    expect(out).toMatchObject({ focus: "", summary: { text: "S", why: "" }, roles: [], gaps: [], other_tips: [] });
    expect(out!.must_haves[0]!.coverage).toBe("partial");
  });

  it("is null for non-objects", () => {
    expect(normalizeTailoring(null)).toBeNull();
    expect(normalizeTailoring("x")).toBeNull();
  });
});
