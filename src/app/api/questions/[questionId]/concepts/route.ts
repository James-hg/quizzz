import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

import { setQuestionConceptsSchema } from "@/lib/schemas";
import { questionConceptsOf, setQuestionConcepts } from "@/server/concepts/service";

type Ctx = { params: Promise<{ questionId: string }> };

export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  return NextResponse.json({ concepts: await questionConceptsOf(getDb(), user.id, id) });
});

/** Replaces the question's topics with exactly this list. */
export const PUT = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  const input = await readJson(request, setQuestionConceptsSchema);
  return NextResponse.json({
    concepts: await setQuestionConcepts(getDb(), user.id, id, input.concepts),
  });
});
