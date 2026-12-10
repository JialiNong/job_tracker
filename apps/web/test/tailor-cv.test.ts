import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@tracker/db/client";
import type { LlmClient } from "@tracker/matching";
import { runCvTailoring } from "@/server/tailor-cv";

const ID = "aaaaaaaaaaaaaaaaaaaaaaaa";
const JD = "We are hiring a frontend engineer to build our shop dashboard in React and TypeScript. ".repeat(8);
const ANSWER = {
  focus: "React frontend", must_haves: [{ requirement: "React", coverage: "strong", evidence: "Zhuanzhuan" }],
  summary: { text: "Frontend engineer.", why: "" }, roles: [], business_angle: "", gaps: [], other_tips: [],
};

function setup(description: string) {
  const updatedAt = new Date("2026-12-01T08:00:00Z");
  const saved: Record<string, unknown>[] = [];
  const prompts: string[] = [];
  const prisma = {
    application: {
      findUnique: async () => ({
        id: ID, updatedAt,
        job: {
          title: "Frontend Engineer", company: "Acme", description, manualFields: [], detailsFetchedAt: new Date(),
          linkReplacedAt: null, currentAnalysis: { companyKey: "acme" },
        },
      }),
      update: async (args: { data: Record<string, unknown> }) => { saved.push(args.data); return {}; },
    },
    companyProfile: { findUnique: async () => ({ business: "Shop software", productType: "b2b_saas", vertical: "retail" }) },
  } as unknown as PrismaClient;
  const client = {
    responses: { create: async (p: { input: string }) => { prompts.push(p.input); return { output_text: JSON.stringify(ANSWER) }; } },
  } as unknown as LlmClient;
  return { prisma, client, saved, prompts, updatedAt };
}

describe("runCvTailoring", () => {
  it("stores the answer with its date and model, keeping the card's updatedAt", async () => {
    process.env.MATCH_PROFILE_PATH = new URL("./fixtures/cv.md", import.meta.url).pathname;
    const { prisma, client, saved, prompts, updatedAt } = setup(JD);
    const out = await runCvTailoring(prisma, ID, client);
    expect(out.status).toBe(200);
    expect(out.body.tailoring).toMatchObject({ focus: "React frontend", model: expect.any(String), generated_at: expect.any(String) });
    expect(saved[0]!.updatedAt).toBe(updatedAt);
    expect(saved[0]!.cvTailoring).toMatchObject({ focus: "React frontend" });
    expect(prompts[0]).toContain("type: b2b_saas");
    expect(prompts[0]).toContain("FIXTURE CV");
  });

  it("refuses a card without a usable JD and writes nothing", async () => {
    const { prisma, client, saved } = setup("");
    const out = await runCvTailoring(prisma, ID, client);
    expect(out.status).toBe(409);
    expect(saved).toEqual([]);
  });
});
