/**
 * Tailor CV on one Tracker card: read the stored JD and the CV
 * (docs/user_profile.md), ask the model how to aim the CV at this job, and
 * keep the latest answer on the card (applications.cv_tailoring). A failed
 * call keeps the previous answer.
 *
 * It needs a usable stored JD, the same rule as Run AI (storedJdBlocker).
 */
import { now as clockNow } from "@tracker/core";
import type { Prisma, PrismaClient } from "@tracker/db/client";
import { type LlmClient, OutOfCreditsError, type StoredCvTailoring, createOpenAiClient, tailorCv } from "@tracker/matching";
import { loadMatchingDocs } from "@tracker/pipeline/docs";
import { storedJdBlocker } from "./run-ai";

type Result = { status: number; body: Record<string, unknown> };

const CARD_SELECT = {
  id: true,
  updatedAt: true,
  job: {
    select: {
      title: true, company: true, description: true, manualFields: true, detailsFetchedAt: true, linkReplacedAt: true,
      currentAnalysis: { select: { companyKey: true } },
    },
  },
} satisfies Prisma.ApplicationSelect;

/** GET /api/jobs/<id>/tailor-cv: the stored answer (null when never run). */
export async function getCvTailoring(prisma: PrismaClient, cardId: string): Promise<Result> {
  const card = await prisma.application.findUnique({ where: { id: cardId }, select: { cvTailoring: true } });
  if (!card) return { status: 404, body: { error: "Job not found" } };
  return { status: 200, body: { tailoring: card.cvTailoring ?? null } };
}

/** POST /api/jobs/<id>/tailor-cv: run it and store the answer. */
export async function runCvTailoring(prisma: PrismaClient, cardId: string, client?: LlmClient): Promise<Result> {
  const card = await prisma.application.findUnique({ where: { id: cardId }, select: CARD_SELECT });
  if (!card) return { status: 404, body: { error: "Job not found" } };
  const job = card.job;
  const blocker = storedJdBlocker(job);
  if (blocker) return { status: 409, body: { error: blocker.error.replace("Run AI again", "Tailor CV again") } };
  if (!process.env.OPENAI_API_KEY && !client) return { status: 503, body: { error: "OPENAI_API_KEY is not set on this server" } };
  const { cv } = await loadMatchingDocs();
  if (!cv) return { status: 503, body: { error: "Missing user profile (docs/user_profile.md)" } };

  const key = job.currentAnalysis?.companyKey;
  const profile = key ? await prisma.companyProfile.findUnique({ where: { key } }) : null;
  try {
    const { tailoring, model } = await tailorCv(client ?? (await createOpenAiClient()), {
      title: job.title, company: job.company, description: job.description,
      business: profile && { business: profile.business, product_type: profile.productType, vertical: profile.vertical },
    }, cv);
    const stored: StoredCvTailoring = { ...tailoring, generated_at: clockNow().toISOString(), model };
    // Keep updatedAt (Prisma would bump it): suggestions are not progress on the application
    await prisma.application.update({
      where: { id: cardId }, data: { cvTailoring: stored as unknown as Prisma.InputJsonValue, updatedAt: card.updatedAt },
    });
    return { status: 200, body: { tailoring: stored } };
  } catch (err) {
    if (err instanceof OutOfCreditsError) return { status: 402, body: { error: err.message } };
    return { status: 502, body: { error: `Tailor CV failed: ${(err as Error).message}` } };
  }
}
