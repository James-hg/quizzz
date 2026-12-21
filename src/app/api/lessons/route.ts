import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { startLessonSchema } from "@/lib/schemas";
import { startLesson } from "@/server/lessons/service";
import { readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Learn a topic". 201 for a new lesson, 200 when resuming one, or 200 with
 * `{ available: false, reason }` when the course has no material for it.
 */
export const POST = handleRoute(async (request: Request) => {
  const user = await requireUser(request);
  const { conceptId } = await readJson(request, startLessonSchema);
  const result = await startLesson(getDb(), user.id, conceptId);
  return NextResponse.json(result, { status: result.available && result.created ? 201 : 200 });
});
