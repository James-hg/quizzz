import { NextResponse } from "next/server";
import { requireUser } from "@/server/auth/session";
import { setCourseArchived } from "@/server/content/archive";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";
import { parseId } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ courseId: string }> };

const set = (archived: boolean) =>
  handleRoute(async (request: Request, { params }: Ctx) => {
    const user = await requireUser(request);
    const id = parseId((await params).courseId, "Course");
    await setCourseArchived(getDb(), user.id, id, archived);
    return new NextResponse(null, { status: 204 });
  });

/** Puts a course away, or brings it back. POST archives, DELETE restores. */
export const POST = set(true);
export const DELETE = set(false);
