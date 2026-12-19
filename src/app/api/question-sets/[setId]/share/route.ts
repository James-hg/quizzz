import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { getShareStatus, publishSet, revokeShare } from "@/server/sharing/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ setId: string }> };

/** The set's live share (or null) and how many questions a copy gets. Never any student data. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).setId, "Question set");
  return NextResponse.json(await getShareStatus(getDb(), user.id, id));
});

/** Publishes the set (or returns its live share). */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).setId, "Question set");
  return NextResponse.json(await publishSet(getDb(), user.id, id));
});

/** Revokes the live share: no new copies. Existing copies stay with the students. */
export const DELETE = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).setId, "Question set");
  await revokeShare(getDb(), user.id, id);
  return new NextResponse(null, { status: 204 });
});
