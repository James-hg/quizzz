import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { updateProfileSchema } from "@/lib/schemas";
import { assertPassword, deleteAccount, limitPasswordTries } from "@/server/account/service";
import { isAuthDisabled, LOCAL_EMAIL } from "@/server/auth/local-user";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { user } from "@/server/db/schema";
import { badRequest, conflict, handleRoute } from "@/server/http/errors";
import { readJson } from "@/server/http/request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const publicFields = {
  id: user.id,
  email: user.email,
  name: user.name,
  displayName: user.displayName,
  timezone: user.timezone,
  reduceMotion: user.reduceMotion,
};

export const GET = handleRoute(async (request: Request) => {
  const current = await requireUser(request);
  return NextResponse.json({ user: current });
});

export const PATCH = handleRoute(async (request: Request) => {
  const current = await requireUser(request);
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    throw badRequest("Request body must be JSON");
  }
  const input = updateProfileSchema.parse(json);
  const db = getDb();

  if (input.email) {
    const email = input.email.toLowerCase();
    // The local user is found again by its email after a restart; changing it would orphan
    // everything created while login was off.
    if (isAuthDisabled() && email !== LOCAL_EMAIL) {
      throw badRequest(
        "The local user's email cannot be changed while login is turned off.",
        "local_user_email_fixed",
      );
    }
    const [taken] = await db.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (taken && taken.id !== current.id) throw conflict("Email already in use", "email_taken");
    input.email = email;
  }

  try {
    const [updated] = await db
      .update(user)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(user.id, current.id))
      .returning(publicFields);
    return NextResponse.json({ user: updated });
  } catch (error) {
    // Lost a race against another request taking the same email.
    if ((error as { cause?: { code?: string } }).cause?.code === "23505") {
      throw conflict("Email already in use", "email_taken");
    }
    throw error;
  }
});

const deleteSchema = z.object({ password: z.string().min(1).max(200) });

/**
 * Deletes your account and everything in it, after the password is given again. Not possible while
 * sign-in is turned off, when the account is the shared local one.
 */
export const DELETE = handleRoute(async (request: Request) => {
  const current = await requireUser(request);
  if (isAuthDisabled()) {
    throw conflict("Sign-in is turned off, so there is no account to delete.", "auth_disabled");
  }
  const { password } = await readJson(request, deleteSchema);
  const db = getDb();
  limitPasswordTries(current.id);
  await assertPassword(db, current.id, password);
  await deleteAccount(db, current.id);
  return new Response(null, { status: 204 });
});
