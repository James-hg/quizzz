import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { completeLesson } from "@/server/lessons/service";
import { parseId } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handleRoute(
  async (request: Request, { params }: { params: Promise<{ lessonId: string }> }) => {
    const user = await requireUser(request);
    const id = parseId((await params).lessonId, "Lesson");
    return NextResponse.json({ lesson: await completeLesson(getDb(), user.id, id) });
  },
);
