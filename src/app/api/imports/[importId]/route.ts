import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { getImport } from "@/server/import/drafts";
import { deleteImport } from "@/server/import/remove";
import { getStorage } from "@/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ importId: string }> };

export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).importId, "Import");
  return NextResponse.json({ import: await getImport(getDb(), user.id, id) });
});

/** Only an import that was never published can be deleted. */
export const DELETE = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).importId, "Import");
  await deleteImport(getDb(), getStorage(), user.id, id);
  return new NextResponse(null, { status: 204 });
});
