import { NextResponse } from "next/server";
import { resolveReportSchema } from "@/lib/schemas";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { resolveReport } from "@/server/reports/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handleRoute(
  async (request: Request, { params }: { params: Promise<{ reportId: string }> }) => {
    const user = await requireUser(request);
    const id = parseId((await params).reportId, "Report");
    const { action } = await readJson(request, resolveReportSchema);
    return NextResponse.json({ report: await resolveReport(getDb(), user.id, id, action) });
  },
);
