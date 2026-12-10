/**
 * GET / POST /api/jobs/<id>/tailor-cv: the stored Tailor CV answer, or run
 * it again on the stored JD (one model call, in this request).
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@tracker/db/client";
import { DEMO_BLOCKED_MESSAGE, isDemoMode } from "@/lib/demo";
import { isRecordId, jsonError } from "@/lib/http";
import { getCvTailoring, runCvTailoring } from "@/server/tailor-cv";

export const dynamic = "force-dynamic";
// One reasoning call that writes a few hundred words
export const maxDuration = 120;

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { id } = await params;
  if (!isRecordId(id)) return jsonError("Invalid id", 400);
  const result = await getCvTailoring(prisma, id);
  return NextResponse.json(result.body, { status: result.status });
}

export async function POST(_req: NextRequest, { params }: Ctx) {
  if (isDemoMode()) return jsonError(DEMO_BLOCKED_MESSAGE, 503);
  const { id } = await params;
  if (!isRecordId(id)) return jsonError("Invalid id", 400);
  const result = await runCvTailoring(prisma, id);
  return NextResponse.json(result.body, { status: result.status });
}
