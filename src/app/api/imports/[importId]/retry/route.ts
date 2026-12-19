import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { retryImport } from "@/server/import/drafts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ importId: string }> };

/** Reads a failed import again from its stored file. Answers 202 with the job to follow. */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).importId, "Import");
  return NextResponse.json({ import: await retryImport(getDb(), user.id, id) }, { status: 202 });
});
