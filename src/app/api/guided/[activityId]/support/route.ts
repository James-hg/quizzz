import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { supportGuidedSchema } from "@/lib/schemas";
import { supportGuided } from "@/server/guided/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ activityId: string }> };

/** More support (`reveal`), less (`fade`), or closing a fully worked example (`finish`). */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).activityId, "Activity");
  const { action } = await readJson(request, supportGuidedSchema);
  return NextResponse.json({ activity: await supportGuided(getDb(), user.id, id, action) });
});
