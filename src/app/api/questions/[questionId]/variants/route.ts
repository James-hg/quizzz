import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { generateVariants, MAX_VARIANTS_PER_REQUEST } from "@/server/variants/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ questionId: string }> };

const bodySchema = z.object({
  count: z.number().int().min(1).max(MAX_VARIANTS_PER_REQUEST).default(3),
});

/**
 * Makes new questions from the template, excluded until approved in the review queue. `withheld`
 * says why fewer than asked were made.
 */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  const { count } = await readJson(request, bodySchema);
  const result = await generateVariants(getDb(), user.id, id, count);
  return NextResponse.json(result, { status: result.created ? 201 : 200 });
});
