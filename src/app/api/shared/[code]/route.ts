import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { previewShare } from "@/server/sharing/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ code: string }> };

/** What a shared set holds, before joining. Unknown and revoked codes are 404. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  return NextResponse.json({ shared: await previewShare(getDb(), user.id, (await params).code) });
});
