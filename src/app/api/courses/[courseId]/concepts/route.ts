import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { createConceptSchema } from "@/lib/schemas";
import { createConcept, listConcepts } from "@/server/concepts/service";

type Ctx = { params: Promise<{ courseId: string }> };

/** Topics and contrasts of a course, including AI suggestions that are waiting for approval. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const courseId = parseId((await params).courseId, "Course");
  return NextResponse.json(await listConcepts(getDb(), user.id, courseId));
});

export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const courseId = parseId((await params).courseId, "Course");
  const input = await readJson(request, createConceptSchema);
  return NextResponse.json(
    { concept: await createConcept(getDb(), user.id, courseId, input) },
    { status: 201 },
  );
});
