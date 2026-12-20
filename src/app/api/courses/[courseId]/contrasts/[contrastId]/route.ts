import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { updateContrastSchema } from "@/lib/schemas";
import { deleteContrast, updateContrast } from "@/server/concepts/service";

type Ctx = { params: Promise<{ courseId: string; contrastId: string }> };

async function ids({ params }: Ctx) {
  const p = await params;
  return { courseId: parseId(p.courseId, "Course"), id: parseId(p.contrastId, "Contrast") };
}

export const PATCH = handleRoute(async (request: Request, ctx: Ctx) => {
  const user = await requireUser(request);
  const { courseId, id } = await ids(ctx);
  const input = await readJson(request, updateContrastSchema);
  return NextResponse.json({
    contrast: await updateContrast(getDb(), user.id, courseId, id, input),
  });
});

export const DELETE = handleRoute(async (request: Request, ctx: Ctx) => {
  const user = await requireUser(request);
  const { courseId, id } = await ids(ctx);
  await deleteContrast(getDb(), user.id, courseId, id);
  return new NextResponse(null, { status: 204 });
});
