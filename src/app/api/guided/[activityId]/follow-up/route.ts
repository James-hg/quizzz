import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { startFollowUp } from "@/server/guided/service";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ activityId: string }> };

/**
 * Starts the independent follow-up: a different related question, as an ordinary scored session.
 * `{ sessionId: null }` when the course has none; the example is never reused.
 */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).activityId, "Activity");
  const started = await startFollowUp(getDb(), user.id, id);
  return NextResponse.json(started ?? { sessionId: null }, { status: started ? 201 : 200 });
});
