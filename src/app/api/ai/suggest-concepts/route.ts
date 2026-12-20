import { NextResponse } from "next/server";
import { suggestConceptsRequestSchema } from "@/lib/schemas";
import { requireAi } from "@/server/ai/guard";
import { startSuggestions } from "@/server/concepts/suggest";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";
import { jobView } from "@/server/jobs/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts a job that suggests topics, tags and contrasts for a course (follow it with
 * `/api/jobs/:id`, driven by `/advance` or `npm run worker`). Suggestions are saved unapproved.
 */
export const POST = handleRoute(async (request: Request) => {
  const { user } = await requireAi(request);
  const input = await readJson(request, suggestConceptsRequestSchema);
  return NextResponse.json(
    { job: jobView(await startSuggestions(getDb(), user.id, input.courseId)) },
    { status: 202 },
  );
});
