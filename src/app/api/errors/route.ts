import { z } from "zod";
import { mayReport, recordError } from "@/server/app-errors/record";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";

export const runtime = "nodejs";

const body = z.object({
  name: z.string().max(200),
  message: z.string().max(2000),
  stack: z.string().max(10_000).optional(),
  path: z.string().max(500),
});

/** A crash in the signed-in person's browser. Who they are is only used to limit how many. */
export const POST = handleRoute(async (request: Request) => {
  const user = await requireUser(request);
  const { path, ...error } = await readJson(request, body);
  if (mayReport(user.id)) {
    await recordError(getDb(), {
      source: "browser",
      error,
      route: path,
      userAgent: request.headers.get("user-agent"),
    });
  }
  return new Response(null, { status: 204 });
});
