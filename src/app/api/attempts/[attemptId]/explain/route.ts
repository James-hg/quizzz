import { NextResponse } from "next/server";
import { explanationFeedbackSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { explainAnswer, rateExplanation } from "@/server/tutor/explain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ attemptId: string }> };

const NO_STORE = { "Cache-Control": "private, no-store" };

/** "Why was I wrong?" about one stored answer. Asking again returns the stored text. */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  await requireUser(request);
  const id = parseId((await params).attemptId, "Answer");
  const explanation = await explainAnswer(getDb(), request, id);
  return NextResponse.json({ explanation }, { headers: NO_STORE });
});

/** Records the answer to "Did this help?". */
export const PATCH = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).attemptId, "Answer");
  const input = await readJson(request, explanationFeedbackSchema);
  await rateExplanation(getDb(), user.id, id, input);
  return NextResponse.json({ helpful: input.helpful }, { headers: NO_STORE });
});
