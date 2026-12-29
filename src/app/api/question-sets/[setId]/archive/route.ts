import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { setQuestionSetArchived } from "@/server/content/archive";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ setId: string }> };

const set = (archived: boolean) =>
  handleRoute(async (request: Request, { params }: Ctx) => {
    const user = await requireUser(request);
    const id = parseId((await params).setId, "Question set");
    await setQuestionSetArchived(getDb(), user.id, id, archived);
    return new NextResponse(null, { status: 204 });
  });

/** Puts a question set away, or brings it back. POST archives, DELETE restores. */
export const POST = set(true);
export const DELETE = set(false);
