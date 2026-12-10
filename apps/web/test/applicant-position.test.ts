import { describe, expect, it } from "vitest";
import type { PrismaClient } from "@tracker/db/client";
import { setApplicantPosition } from "@/server/tracker-writes";

const ID = "aaaaaaaaaaaaaaaaaaaaaaaa";

function prismaFor(card: { status: string; events: { step: string; at: Date }[]; appliedAt?: Date | null } | null) {
  const writes = { appUpdates: [] as Record<string, unknown>[], eventsCreated: [] as unknown[] };
  const row = card && {
    id: ID, status: card.status, appliedAt: card.appliedAt ?? null, updatedAt: new Date(), addedAt: new Date(), events: card.events,
    job: {},
  };
  const application = {
    findUnique: async () => row,
    update: async (args: { data: Record<string, unknown> }) => {
      if (!row) throw Object.assign(new Error("missing"), { code: "P2025" });
      writes.appUpdates.push(args.data);
      return {};
    },
  };
  const tx = {
    application,
    applicationEvent: {
      deleteMany: async () => ({}),
      createMany: async (args: { data: unknown[] }) => { writes.eventsCreated.push(...args.data); return {}; },
    },
  };
  const prisma = { application, $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) };
  return { prisma: prisma as unknown as PrismaClient, writes };
}

describe("setApplicantPosition", () => {
  it("marks a Not applied card Applied now and saves the position", async () => {
    const { prisma, writes } = prismaFor({ status: "pending", events: [] });
    const out = await setApplicantPosition(prisma, ID, { applicant_position: "25" });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ ok: true, applicant_position: 25, status: "applied" });
    expect(out.body.application_timeline).toHaveLength(1);
    expect(writes.eventsCreated).toMatchObject([{ applicationId: ID, step: "applied" }]);
    // The number is saved first, then Applied
    expect(writes.appUpdates[0]).toMatchObject({ applicantPosition: 25 });
    expect(writes.appUpdates[1]).toMatchObject({ status: "applied" });
    expect(writes.appUpdates[1]!.appliedAt).toBeInstanceOf(Date);
  });

  it("leaves progress alone on an applied card or a side status", async () => {
    for (const card of [
      { status: "applied", events: [{ step: "applied", at: new Date("2026-12-01T10:00:00Z") }] },
      { status: "unsuitable", events: [] },
    ]) {
      const { prisma, writes } = prismaFor(card);
      const out = await setApplicantPosition(prisma, ID, { applicant_position: 7 });
      expect(out.body).toEqual({ ok: true, applicant_position: 7 });
      expect(writes.eventsCreated).toEqual([]);
      expect(writes.appUpdates).toHaveLength(1);
    }
  });

  it("clearing the position never records Applied", async () => {
    const { prisma, writes } = prismaFor({ status: "pending", events: [] });
    const out = await setApplicantPosition(prisma, ID, { applicant_position: "" });
    expect(out.body).toEqual({ ok: true, applicant_position: null });
    expect(writes.eventsCreated).toEqual([]);
  });

  it("rejects a bad value and 404s a missing card", async () => {
    expect((await setApplicantPosition(prismaFor({ status: "pending", events: [] }).prisma, ID, { applicant_position: "abc" })).status).toBe(400);
    expect((await setApplicantPosition(prismaFor(null).prisma, ID, { applicant_position: 3 })).status).toBe(404);
  });
});
