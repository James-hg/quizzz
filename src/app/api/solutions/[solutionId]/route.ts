import { NextResponse } from "next/server";
import { solutionInputSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { removeSolution, updateSolution } from "@/server/solutions/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ solutionId: string }> };

/** Saves an edit as a new version. */
export const PUT = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).solutionId, "Solution");
  const input = await readJson(request, solutionInputSchema);
  return NextResponse.json({ solution: await updateSolution(getDb(), user.id, id, input) });
});

export const DELETE = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).solutionId, "Solution");
  await removeSolution(getDb(), user.id, id);
  return new NextResponse(null, { status: 204 });
});
