import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { answerStepSchema } from "@/lib/schemas";
import { answerStep } from "@/server/guided/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ activityId: string }> };

/** Checks the next step. Retrying with the same idempotency key adds nothing. */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).activityId, "Activity");
  const input = await readJson(request, answerStepSchema);
  return NextResponse.json(await answerStep(getDb(), user.id, id, input));
});
