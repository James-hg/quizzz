import "server-only";
import { headers } from "next/headers";
import { getAuth } from "./index";
import { getLocalUser, isAuthDisabled } from "./local-user";
import { unauthorized } from "@/server/http/errors";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  displayName: string | null;
  timezone: string;
  reduceMotion: boolean;
};

async function userFromHeaders(requestHeaders: Headers): Promise<SessionUser | null> {
  // Login switched off for local use: no cookie is needed or looked at.
  if (isAuthDisabled()) return getLocalUser();
  const result = await getAuth().api.getSession({ headers: requestHeaders });
  if (!result) return null;
  const u = result.user as typeof result.user & {
    displayName?: string | null;
    timezone?: string;
    reduceMotion?: boolean;
  };
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    displayName: u.displayName ?? null,
    timezone: u.timezone ?? "UTC",
    reduceMotion: u.reduceMotion ?? false,
  };
}

/** For Route Handlers: the signed-in user, or a typed 401 (missing or expired session). */
export async function requireUser(request: Request): Promise<SessionUser> {
  const user = await userFromHeaders(request.headers);
  if (!user) throw unauthorized();
  return user;
}

/** For Server Components and actions: the signed-in user, or null. */
export async function getOptionalUser(): Promise<SessionUser | null> {
  return userFromHeaders(await headers());
}
