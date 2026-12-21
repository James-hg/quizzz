import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { predictionSchema } from "@/lib/schemas";
import { predict } from "@/server/lessons/service";
import { parseId, readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ lessonId: string; predictionId: string }> };

/** A prediction, "I don't know yet" or a skip. Ungraded: nothing is scored or scheduled. */
export const PUT = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const { lessonId, predictionId } = await params;
  const input = await readJson(request, predictionSchema);
  const lesson = await predict(
    getDb(),
    user.id,
    parseId(lessonId, "Lesson"),
    parseId(predictionId, "Prediction"),
    input,
  );
  return NextResponse.json({ lesson });
});
