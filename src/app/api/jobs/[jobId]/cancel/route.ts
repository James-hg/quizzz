import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { cancelJob, jobView } from "@/server/jobs/runner";
import { ensureJobHandlersRegistered } from "@/server/jobs/setup";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ jobId: string }> };

/** Stops the job. A finished job answers 409 `job_finished`. */
export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).jobId, "Job");
  ensureJobHandlersRegistered();
  return NextResponse.json({ job: jobView(await cancelJob(getDb(), user.id, id)) });
});
