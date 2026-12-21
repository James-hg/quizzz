import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { resolvePrediction } from "@/server/lessons/service";
import { parseId } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ lessonId: string; predictionId: string }> };

export const POST = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const { lessonId, predictionId } = await params;
  const lesson = await resolvePrediction(
    getDb(),
    user.id,
    parseId(lessonId, "Lesson"),
    parseId(predictionId, "Prediction"),
  );
  return NextResponse.json({ lesson });
});
