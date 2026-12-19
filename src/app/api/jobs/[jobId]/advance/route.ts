import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { advanceJob, jobView } from "@/server/jobs/runner";
import { ensureJobHandlersRegistered } from "@/server/jobs/setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** One step fits well within this; it lets hosts that cap request time run it. */
export const maxDuration = 60;

type Ctx = { params: Promise<{ jobId: string }> };

/**
 * Runs one step of the job in this request, for servers with no worker. The import screen calls it
 * while it is open. A job a worker is running, or one waiting to retry, is reported unchanged.
 */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).jobId, "Job");
  ensureJobHandlersRegistered();
  const { job, advanced } = await advanceJob(getDb(), user.id, id);
  return NextResponse.json({ job: jobView(job), advanced });
});
