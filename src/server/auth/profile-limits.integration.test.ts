import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { getDb } from "@/server/db";
import { user } from "@/server/db/schema";
import { authRequest, cookieFrom } from "@/test/auth-helpers";
import { deleteUsers } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
const made: string[] = [];
afterAll(async () => {
  await deleteUsers(db, made);
});

const post = (path: string, body: unknown, cookie?: string) =>
  authPost(authRequest(path, { body, cookie }));

async function signUp(fields: Record<string, unknown>) {
  const email = `${randomUUID()}@example.test`;
  const response = await post("/api/auth/sign-up/email", {
    email,
    password: "correct horse",
    name: "Sam",
    ...fields,
  });
  const [row] = await db.select().from(user).where(eq(user.email, email));
  if (row) made.push(row.id);
  return { response, row, email, body: await response.clone().json() };
}

const stored = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0]!;

const long = "x".repeat(81);
const refused = [
  { name: long },
  { name: "x".repeat(100_000) },
  { name: "   " },
  { name: "" },
  { name: 12345 },
  { displayName: long },
  { displayName: "  " },
  { image: "https://example.test/a.png" },
  { image: "x".repeat(100_000) },
];

describe("sign-up", () => {
  it.each(refused)("refuses %o with a clear 400 and creates nothing", async (fields) => {
    const { response, row, body } = await signUp(fields);
    expect(response.status, JSON.stringify(body).slice(0, 200)).toBe(400);
    expect(body.message).toMatch(/1 to 80 characters|pictures are not supported|\[body\./);
    expect(row).toBeUndefined();
  });

  it("accepts 80 characters and stores names trimmed", async () => {
    const { response, row } = await signUp({
      name: `  ${"y".repeat(80)}  `,
      displayName: " Sam K ",
    });
    expect(response.status).toBe(200);
    expect(row).toMatchObject({ name: "y".repeat(80), displayName: "Sam K" });
  });
});

describe("update-user", () => {
  async function account() {
    const { response, row } = await signUp({ displayName: "Sam K" });
    const cookie = cookieFrom(response);
    return { id: row!.id, update: (body: unknown) => post("/api/auth/update-user", body, cookie) };
  }

  it.each([...refused, { name: null }, { name: long, displayName: "ok" }])(
    "refuses %o and changes nothing",
    async (fields) => {
      const { id, update } = await account();
      const response = await update(fields);
      expect(response.status).toBe(400);
      expect(await stored(id)).toMatchObject({ name: "Sam", displayName: "Sam K", image: null });
    },
  );

  it("accepts valid names, and clearing the display name", async () => {
    const { id, update } = await account();
    expect((await update({ name: " New name " })).status).toBe(200);
    expect(await stored(id)).toMatchObject({ name: "New name", displayName: "Sam K" });
    expect((await update({ displayName: null })).status).toBe(200);
    expect(await stored(id)).toMatchObject({ name: "New name", displayName: null });
  });
});

describe("an account whose name is already too long", () => {
  it("still signs in, and can change other things", async () => {
    const { row, email } = await signUp({});
    await db
      .update(user)
      .set({ name: long.repeat(10) })
      .where(eq(user.id, row!.id));

    const signedIn = await post("/api/auth/sign-in/email", { email, password: "correct horse" });
    expect(signedIn.status).toBe(200);
    const cookie = cookieFrom(signedIn);
    const changed = await post("/api/auth/update-user", { displayName: "Short" }, cookie);
    expect(changed.status).toBe(200);
    expect(await stored(row!.id)).toMatchObject({ name: long.repeat(10), displayName: "Short" });
  });
});
