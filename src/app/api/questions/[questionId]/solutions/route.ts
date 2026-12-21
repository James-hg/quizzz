import { NextResponse } from "next/server";
import { solutionInputSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { createSolution, listSolutions } from "@/server/solutions/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ questionId: string }> };

/** Worked solutions of a question. Owner only: they contain the answer. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  return NextResponse.json(
    { solutions: await listSolutions(getDb(), user.id, id) },
    { headers: { "Cache-Control": "no-store" } },
  );
});

export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  const input = await readJson(request, solutionInputSchema);
  return NextResponse.json(
    { solution: await createSolution(getDb(), user.id, id, input) },
    { status: 201 },
  );
});
