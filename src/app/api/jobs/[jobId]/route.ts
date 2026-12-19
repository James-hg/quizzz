import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { getOwnedJob, jobView } from "@/server/jobs/runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ jobId: string }> };

/** The job's status and progress. Only the user who started it can read it. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).jobId, "Job");
  return NextResponse.json({ job: jobView(await getOwnedJob(getDb(), user.id, id)) });
});
