import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { updateConceptSchema } from "@/lib/schemas";
import { deleteConcept, updateConcept } from "@/server/concepts/service";

type Ctx = { params: Promise<{ courseId: string; conceptId: string }> };

async function ids({ params }: Ctx) {
  const p = await params;
  return { courseId: parseId(p.courseId, "Course"), conceptId: parseId(p.conceptId, "Topic") };
}

/** Edits a topic. `approve: true` accepts an AI suggestion and its proposed question tags. */
export const PATCH = handleRoute(async (request: Request, ctx: Ctx) => {
  const user = await requireUser(request);
  const { courseId, conceptId } = await ids(ctx);
  const input = await readJson(request, updateConceptSchema);
  return NextResponse.json({
    concept: await updateConcept(getDb(), user.id, courseId, conceptId, input),
  });
});

export const DELETE = handleRoute(async (request: Request, ctx: Ctx) => {
  const user = await requireUser(request);
  const { courseId, conceptId } = await ids(ctx);
  await deleteConcept(getDb(), user.id, courseId, conceptId);
  return new NextResponse(null, { status: 204 });
});
