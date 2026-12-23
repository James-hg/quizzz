import { NextResponse, type NextRequest } from "next/server";
import { PAGE_PATH_HEADER } from "@/lib/next-path";

/**
 * Tells Server Components which page was asked for, which they cannot see otherwise, so that
 * `requirePageUser` can bring a signed-out visitor back to it. It decides nothing about access:
 * every page still checks the session itself.
 */
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  // `set`, not `append`: whatever the client sent under this name is replaced.
  headers.set(PAGE_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Pages only. API routes must stay out: Proxy buffers request bodies, up to a size limit.
  matcher: ["/((?!api/|_next/|runner/).*)"],
};
