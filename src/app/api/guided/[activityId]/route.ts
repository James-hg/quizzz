import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { getGuided } from "@/server/guided/service";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ activityId: string }> };

/** The example as far as it has got. Blank steps carry no code. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).activityId, "Activity");
  return NextResponse.json({ activity: await getGuided(getDb(), user.id, id) });
});
