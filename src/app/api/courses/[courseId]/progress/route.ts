import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";
import { courseProgress } from "@/server/progress/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Your own practice records for one course, by topic, exercise type and question set. */
export const GET = handleRoute(
  async (request: Request, { params }: { params: Promise<{ courseId: string }> }) => {
    const user = await requireUser(request);
    const id = parseId((await params).courseId, "Course");
    return NextResponse.json(await courseProgress(getDb(), user.id, id));
  },
);
