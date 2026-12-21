import { NextResponse } from "next/server";
import { reportSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { reportQuestion } from "@/server/reports/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** "This question is broken": it leaves practice until the report is resolved. */
export const POST = handleRoute(
  async (request: Request, { params }: { params: Promise<{ questionId: string }> }) => {
    const user = await requireUser(request);
    const id = parseId((await params).questionId, "Question");
    const input = await readJson(request, reportSchema);
    const { report, created } = await reportQuestion(getDb(), user.id, id, input);
    return NextResponse.json({ report }, { status: created ? 201 : 200 });
  },
);
