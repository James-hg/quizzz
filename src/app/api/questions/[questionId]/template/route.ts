import { NextResponse } from "next/server";
import { templateSpecSchema } from "@/lib/variants/template";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId, readJson } from "@/server/http/request";
import { deleteTemplate, getTemplate, saveTemplate } from "@/server/variants/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ questionId: string }> };

const noStore = { "Cache-Control": "no-store" };

/** The owner's template and the variants made from it. It contains the answer rule. */
export const GET = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  return NextResponse.json(await getTemplate(getDb(), user.id, id), { headers: noStore });
});

/** Saves the template if it can make a checked question, and returns one example. */
export const PUT = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  const spec = await readJson(request, templateSpecSchema);
  return NextResponse.json(await saveTemplate(getDb(), user.id, id, spec), { headers: noStore });
});

export const DELETE = handleRoute(async (request: Request, { params }: Ctx) => {
  const user = await requireUser(request);
  const id = parseId((await params).questionId, "Question");
  await deleteTemplate(getDb(), user.id, id);
  return new Response(null, { status: 204 });
});
