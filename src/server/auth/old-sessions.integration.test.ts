import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb } from "@/server/db";
import { account, session, user } from "@/server/db/schema";
import { authRequest } from "@/test/auth-helpers";
import { createAuth } from "./index";

/**
 * An account and a signed-in browser exactly as better-auth 1.7.10 wrote them: the rows, the
 * password hash and the cookie were captured from that version, with this secret. An update of the
 * library must not sign people out or stop their passwords working.
 */
const SECRET = "fixed-test-secret-for-old-sessions";
const EMAIL = "made-before-the-update@example.test";
const PASSWORD = "old account password";
const USER_ID = "8c0c22d3-6a4f-4ab1-bd68-1843c2d0237f";
const COOKIE =
  "better-auth.session_token=q9hNRXPERhTgM7vGeyY8dq98kBVigF9x.G%2F7mGzA3SCULwBMxNKtSzZ0Q8ligg5VnzB9A8cv1TkI%3D";

const handle = createDb(process.env.TEST_DATABASE_URL!, 2);
const db = handle.db;
const auth = createAuth(db, {
  baseURL: "http://localhost:3000",
  secret: SECRET,
  // Sign-ins are counted in the database, in one bucket with those of the other auth tests.
  authRateLimitMax: 1000,
});
const remove = () => db.delete(user).where(eq(user.id, USER_ID));

beforeAll(async () => {
  await remove();
  await db.insert(user).values({ id: USER_ID, name: "Old Hand", email: EMAIL });
  await db.insert(account).values({
    userId: USER_ID,
    accountId: USER_ID,
    providerId: "credential",
    password:
      "9810168bc1eb81e5b910930106e325c9:585ebc2553b1ef628c93983cc4434d13ec34e805f458b9b3a92a4026fa6612450579a093292028017605ac1887689a5e27316c0ddfea29c140cd178772171b13",
    updatedAt: new Date(),
  });
  await db.insert(session).values({
    userId: USER_ID,
    token: "q9hNRXPERhTgM7vGeyY8dq98kBVigF9x",
    expiresAt: new Date(Date.now() + 7 * 86_400_000),
    ipAddress: "",
    userAgent: "",
    updatedAt: new Date(),
  });
});
afterAll(async () => {
  await remove();
  await handle.client.end();
});

describe("after a library update", () => {
  it("still accepts a session made before it", async () => {
    const response = await auth.handler(authRequest("/api/auth/get-session", { cookie: COOKIE }));
    expect(response.status).toBe(200);
    expect((await response.json()).user.email).toBe(EMAIL);
  });

  it("still accepts a password set before it", async () => {
    const response = await auth.handler(
      authRequest("/api/auth/sign-in/email", { body: { email: EMAIL, password: PASSWORD } }),
    );
    expect(response.status).toBe(200);
  });
});
