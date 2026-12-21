import { exportAccount } from "@/server/account/service";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { handleRoute } from "@/server/http/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Downloads everything in your account as a ZIP. Built on request and not kept on the server. */
export const POST = handleRoute(async (request: Request) => {
  const user = await requireUser(request);
  const zip = await exportAccount(getDb(), user.id);
  return new Response(Buffer.from(zip), {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="quizzz-export.zip"',
      "Cache-Control": "no-store",
    },
  });
});
