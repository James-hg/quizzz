import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { removeImportFile } from "@/server/import/remove";
import { getStorage } from "@/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ importId: string }> };

/** Removes a published import's uploaded file and passages. Its questions stay. */
export const DELETE = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).importId, "Import");
  return NextResponse.json({
    import: await removeImportFile(getDb(), getStorage(), user.id, id),
  });
});
