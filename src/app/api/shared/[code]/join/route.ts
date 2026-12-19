import { NextResponse } from "next/server";
import { joinSharedSetSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";
import { joinShare } from "@/server/sharing/service";
import { getStorage } from "@/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ code: string }> };

/**
 * Adds the caller's own copy of a shared set to one of their courses or a new one. Joining
 * again returns the same copy (200) instead of making another.
 */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const body = await readJson(request, joinSharedSetSchema);
  const result = await joinShare(getDb(), getStorage(), user.id, (await params).code, body);
  return NextResponse.json(result, { status: result.alreadyJoined ? 200 : 201 });
});
