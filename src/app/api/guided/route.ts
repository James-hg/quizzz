import { NextResponse } from "next/server";
import { startGuidedSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { startGuided } from "@/server/guided/service";
import { handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * "Walk me through a similar example". 201 with the activity, or 200 with
 * `{ available: false, reason }` when no suitable reviewed solution exists.
 */
export const POST = handleRoute(async (request: Request) => {
  const user = await requireUser(request);
  const { questionId } = await readJson(request, startGuidedSchema);
  const result = await startGuided(getDb(), user.id, questionId);
  return NextResponse.json(result, { status: result.available ? 201 : 200 });
});
