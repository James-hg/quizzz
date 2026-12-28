import { NextResponse } from "next/server";
import { feedbackSchema } from "@/lib/schemas/feedback";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { listOwnFeedback, sendFeedback } from "@/server/feedback/service";
import { handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Your own messages to the person who runs the app, with their status and reply. */
export const GET = handleRoute(async (request: Request) => {
  const user = await requireUser(request);
  return NextResponse.json({ feedback: await listOwnFeedback(getDb(), user.id) });
});

export const POST = handleRoute(async (request: Request) => {
  const user = await requireUser(request);
  const input = await readJson(request, feedbackSchema);
  const { feedback, created } = await sendFeedback(
    getDb(),
    user,
    input,
    request.headers.get("user-agent"),
  );
  return NextResponse.json({ feedback }, { status: created ? 201 : 200 });
});
