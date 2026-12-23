import "server-only";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { PAGE_PATH_HEADER, safeNextPath } from "@/lib/next-path";
import { ApiError } from "@/server/http/errors";
import { getOptionalUser, type SessionUser } from "./session";

/**
 * For Server Component pages: the signed-in user, or a redirect to sign-in that comes back to
 * `next`. Without it, that is the page being asked for (see `src/proxy.ts`).
 */
export async function requirePageUser(next?: string): Promise<SessionUser> {
  const user = await getOptionalUser();
  if (!user) {
    const back = safeNextPath(next ?? (await headers()).get(PAGE_PATH_HEADER));
    redirect(back ? `/sign-in?next=${encodeURIComponent(back)}` : "/sign-in");
  }
  return user;
}

/** Runs a data read; a 404 from the ownership helpers becomes the app's not-found page. */
export async function orNotFound<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Reads a dynamic route param that must be a uuid; anything else is a not-found page. */
export async function idParam<K extends string>(
  params: Promise<Record<K, string>>,
  key: K,
): Promise<string> {
  const value = (await params)[key];
  if (!UUID.test(value)) notFound();
  return value;
}
