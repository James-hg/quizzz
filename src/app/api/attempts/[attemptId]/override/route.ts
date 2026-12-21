import { NextResponse } from "next/server";
import { overrideSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { overrideGrade } from "@/server/reports/override";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Records a disputed grade with its reason. The stored answer and grade are not changed. */
export const POST = handleRoute(
  async (request: Request, { params }: { params: Promise<{ attemptId: string }> }) => {
    const user = await requireUser(request);
    const id = parseId((await params).attemptId, "Answer");
    const input = await readJson(request, overrideSchema);
    const { override, created } = await overrideGrade(getDb(), user.id, id, input);
    return NextResponse.json({ override }, { status: created ? 201 : 200 });
  },
);
