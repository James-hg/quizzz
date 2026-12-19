import { NextResponse } from "next/server";
import { generateFromMaterialRequestSchema } from "@/lib/schemas";
import { requireAi } from "@/server/ai/guard";
import { getDb } from "@/server/db";
import { startGeneration } from "@/server/generation/material";
import { handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";
import { jobView } from "@/server/jobs/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts drafting practice questions from one imported document, as a content job (follow it with
 * `/api/jobs/:id`, driven by `/advance` or `npm run worker`). The questions are saved as
 * unreviewed, excluded proposals in a new question set, and wait in the review queue.
 */
export const POST = handleRoute(async (request: Request) => {
  const { user } = await requireAi(request);
  const input = await readJson(request, generateFromMaterialRequestSchema);
  const { job, questionSetId } = await startGeneration(getDb(), user.id, input);
  return NextResponse.json({ job: jobView(job), questionSetId }, { status: 202 });
});
