/**
 * GET /api/stats/effective: the Effective applications board (JDs read once, then stored).
 * PATCH /api/stats/effective {id, override: "count" | "exclude" | null}: count or exclude
 * one application by hand; null goes back to what its JD says.
 */
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@tracker/db/client";
import { isRecordId, jsonError, readJsonObject } from "@/lib/http";
import { EffectiveNotBuiltError, getEffective, parseOverride, setEffectiveOverride } from "@/server/effective";

export const dynamic = "force-dynamic";
// The first (local) load reads every JD (language detection included): give it room
export const maxDuration = 60;

/** No stored copy on the hosted app: a 503 with what to do, not a crash. */
async function orNotBuilt(run: () => Promise<Response>): Promise<Response> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof EffectiveNotBuiltError) return jsonError(err.message, 503);
    throw err;
  }
}

export async function GET() {
  return orNotBuilt(async () => NextResponse.json(await getEffective(prisma)));
}

export async function PATCH(req: NextRequest) {
  const body = await readJsonObject(req);
  const id = typeof body.id === "string" ? body.id : "";
  if (!isRecordId(id)) return jsonError("Invalid application ID", 400);
  const override = parseOverride(body.override);
  if (override === undefined) return jsonError('override must be "count", "exclude" or null', 400);
  return orNotBuilt(async () => {
    const result = await setEffectiveOverride(prisma, id, override);
    if (!result) return jsonError("Application not on the board", 404);
    return NextResponse.json(result);
  });
}
