import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { createContrastSchema } from "@/lib/schemas";
import { createContrast } from "@/server/concepts/service";

type Ctx = { params: Promise<{ courseId: string }> };

/** A contrast needs a distinguishing clue. */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const courseId = parseId((await params).courseId, "Course");
  const input = await readJson(request, createContrastSchema);
  return NextResponse.json(
    { contrast: await createContrast(getDb(), user.id, courseId, input) },
    { status: 201 },
  );
});
