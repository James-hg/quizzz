import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { mergeConceptSchema } from "@/lib/schemas";
import { mergeConcept } from "@/server/concepts/service";

type Ctx = { params: Promise<{ courseId: string; conceptId: string }> };

/** Moves this topic's question tags, contrasts and evidence into another topic, then removes it. */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const p = await params;
  const input = await readJson(request, mergeConceptSchema);
  const concept = await mergeConcept(
    getDb(),
    user.id,
    parseId(p.courseId, "Course"),
    parseId(p.conceptId, "Topic"),
    input.intoId,
  );
  return NextResponse.json({ concept });
});
