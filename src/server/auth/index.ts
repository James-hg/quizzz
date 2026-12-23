import "server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { getDb, type Database } from "@/server/db";
import { account, rateLimit, session, user, verification } from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { cleanDeep } from "@/server/text";
import { NAME_MAX_LENGTH, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth-rules";
import { displayNameSchema } from "@/lib/schemas/profile";

export { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH };

type AuthOptions = {
  baseURL: string;
  secret: string;
  secureCookies?: boolean;
  /** Per-minute cap on sign-in / sign-up per client IP. */
  authRateLimitMax?: number;
};

const refuseProfile = (message: string): never => {
  throw new APIError("BAD_REQUEST", { code: "INVALID_PROFILE", message });
};

/**
 * What Better Auth is about to write to a user, held to the rules of `PATCH /api/me`. Returns the
 * names trimmed. Fields that are not being changed are not looked at, so an account saved before
 * these rules keeps working.
 */
function checkedProfile(data: Record<string, unknown>) {
  const names: Record<string, string> = {};
  for (const field of ["name", "displayName"]) {
    const value = data[field];
    // A display name, unlike a name, may be cleared.
    if (value === undefined || (value === null && field === "displayName")) continue;
    const parsed = displayNameSchema.safeParse(value);
    if (parsed.success) names[field] = parsed.data;
    else refuseProfile(`Your name must be 1 to ${NAME_MAX_LENGTH} characters.`);
  }
  // The app shows no pictures, so there is no value worth storing.
  if (data.image !== undefined && data.image !== null) {
    refuseProfile("Profile pictures are not supported.");
  }
  return { data: names };
}

export function createAuth(db: Database, options: AuthOptions) {
  const secure = options.secureCookies ?? false;
  const authLimit = { window: 60, max: options.authRateLimitMax ?? 10 };
  return betterAuth({
    baseURL: options.baseURL,
    secret: options.secret,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user, session, account, verification, rateLimit },
    }),
    emailAndPassword: {
      enabled: true,
      // Flip to true when email delivery exists. Local installs need no mail server.
      requireEmailVerification: false,
      // Length only: passwords are never trimmed or otherwise transformed.
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      autoSignIn: true,
    },
    user: {
      additionalFields: {
        displayName: { type: "string", required: false },
        // Written only by PATCH /api/me, which validates it as an IANA zone.
        timezone: { type: "string", required: false, input: false, defaultValue: "UTC" },
        reduceMotion: { type: "boolean", required: false, input: false, defaultValue: false },
      },
    },
    // Checked where the user is written, so every route that writes one is covered.
    databaseHooks: {
      user: {
        create: { before: async (data) => checkedProfile(data) },
        update: { before: async (data) => checkedProfile(data) },
      },
    },
    hooks: {
      // These routes do not go through `readJson`, so their input is cleaned here.
      before: createAuthMiddleware(async (ctx) => ({
        context: {
          ...(ctx.body ? { body: cleanDeep(ctx.body) } : {}),
          ...(ctx.query ? { query: cleanDeep(ctx.query) } : {}),
        },
      })),
    },
    advanced: {
      database: { generateId: "uuid" },
      useSecureCookies: secure,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure },
    },
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": authLimit,
        "/sign-up/email": authLimit,
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;

const globalForAuth = globalThis as unknown as { __quizzzAuth?: Auth };

export function getAuth(): Auth {
  if (!globalForAuth.__quizzzAuth) {
    const env = getEnv();
    globalForAuth.__quizzzAuth = createAuth(getDb(), {
      baseURL: env.BETTER_AUTH_URL,
      secret: env.BETTER_AUTH_SECRET,
      secureCookies: process.env.NODE_ENV === "production",
      authRateLimitMax: Number(process.env.AUTH_RATE_LIMIT_MAX) || 10,
    });
  }
  return globalForAuth.__quizzzAuth;
}
