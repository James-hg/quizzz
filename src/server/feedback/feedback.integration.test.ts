import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { GET, POST } from "@/app/api/feedback/route";
import { getDb } from "@/server/db";
import { feedback } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { listAllFeedback, replyToFeedback, sendFeedback, setFeedbackStatus } from "./service";
import { formatFeedback } from "./terminal";

const db = getDb();
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});
beforeEach(async () => {
  for (const { id } of [alice, bob]) await db.delete(feedback).where(eq(feedback.userId, id));
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

type Body = { id: string; message: string; status: string; reply: string | null; page: string };

const input = (over: Record<string, unknown> = {}) => ({
  kind: "broken" as const,
  message: "The run button does nothing",
  clientKey: randomUUID(),
  ...over,
});
const send = (as: TestUser | null, body: unknown, headers?: Record<string, string>) =>
  call(POST, "/api/feedback", as, { body, headers });
const list = async (as: TestUser) => (await call(GET, "/api/feedback", as)).body.feedback as Body[];
const everything = async () => listAllFeedback(db, { limit: 1000 });
const mine = async (id: string) => (await everything()).find((r) => r.id === id)!;

describe("sending feedback", () => {
  it("stores the page with ids replaced, the browser and the release", async () => {
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0123456789abcdef");
    const sent = await send(alice, input({ page: `/courses/${randomUUID()}/review?x=1` }), {
      "user-agent": "Mozilla/5.0 (Macintosh; Mac OS X 10_15) Chrome/131.0 Safari/537.36",
    });
    vi.unstubAllEnvs();
    expect(sent.status).toBe(201);
    expect(sent.body.feedback).toMatchObject({
      status: "new",
      reply: null,
      page: "/courses/[id]/review",
    });
    expect(await mine(sent.body.feedback.id)).toMatchObject({
      browser: "Chrome 131 on macOS",
      release: "0123456",
    });
  });

  it("replaces invitation codes and stores no page when none is sent", async () => {
    const joined = await send(alice, input({ page: "/join/abcdefghjk" }));
    expect(joined.body.feedback.page).toBe("/join/[code]");
    const without = await send(alice, input({ message: "Another" }));
    expect(without.body.feedback.page).toBeNull();
  });

  it("refuses a message that is empty or too long, and an unknown kind", async () => {
    for (const body of [
      input({ message: "   " }),
      input({ message: "a".repeat(2001) }),
      input({ kind: "complaint" }),
      input({ clientKey: undefined }),
    ]) {
      expect((await send(alice, body)).status).toBe(400);
    }
    expect((await send(alice, input({ message: "a".repeat(2000) }))).status).toBe(201);
  });

  it("asks you to sign in", async () => {
    expect((await send(null, input())).status).toBe(401);
    expect((await call(GET, "/api/feedback", null)).status).toBe(401);
  });

  it("shows you only your own messages", async () => {
    await send(alice, input({ message: "From Alice" }));
    await send(bob, input({ message: "From Bob" }));
    expect((await list(alice)).map((m) => m.message)).toEqual(["From Alice"]);
    expect((await list(bob)).map((m) => m.message)).toEqual(["From Bob"]);
    // Nothing of the owner's side of the row is sent to the student.
    expect(Object.keys((await list(alice))[0]!).sort()).toEqual(
      ["createdAt", "id", "kind", "message", "page", "reply", "status"].sort(),
    );
  });

  it("stores one copy when the same message is sent twice, also at the same moment", async () => {
    const body = input();
    const [first, second] = await Promise.all([send(alice, body), send(alice, body)]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(second.body.feedback.id).toBe(first.body.feedback.id);
    expect((await send(alice, body)).status).toBe(200);
    expect(await list(alice)).toHaveLength(1);
    // The key belongs to one student: someone else using it sees nothing of hers.
    const other = await send(bob, { ...body, message: "Bob's own" });
    expect(other.status).toBe(201);
    expect(other.body.feedback.message).toBe("Bob's own");
  });
});

describe("the daily limit", () => {
  // Tokyo never changes its clocks, so every version of the time zone data agrees on these.
  const sender = () => ({ id: alice.id, timezone: "Asia/Tokyo" });
  // 23:00 on the 10th and 00:30 on the 11th there; both are the 10th in UTC.
  const lateEvening = new Date("2027-01-10T14:00:00Z");
  const nextMorning = new Date("2027-01-10T15:30:00Z");

  it("allows 10 a day in the student's timezone", async () => {
    const first = input();
    await sendFeedback(db, sender(), { ...first, mayEmail: false }, null, lateEvening);
    for (let i = 1; i < 10; i++) {
      await sendFeedback(db, sender(), { ...input(), mayEmail: false }, null, lateEvening);
    }
    await expect(
      sendFeedback(db, sender(), { ...input(), mayEmail: false }, null, lateEvening),
    ).rejects.toMatchObject({ status: 429, code: "feedback_limit" });
    // Sending one that is already stored is still fine.
    await expect(
      sendFeedback(db, sender(), { ...first, mayEmail: false }, null, lateEvening),
    ).resolves.toMatchObject({ created: false });
    await expect(
      sendFeedback(db, sender(), { ...input(), mayEmail: false }, null, nextMorning),
    ).resolves.toMatchObject({ created: true });
  });

  it("holds when many arrive at once", async () => {
    const results = await Promise.all(Array.from({ length: 14 }, () => send(alice, input())));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(10);
    expect(statuses.filter((s) => s === 429)).toHaveLength(4);
    expect((await send(bob, input())).status).toBe(201);
  });
});

describe("for the person who runs the app", () => {
  it("shows the email address only when the student allowed it", async () => {
    const no = await send(alice, input({ message: "Do not write" }));
    const yes = await send(bob, input({ message: "Write me", mayEmail: true }));
    const withheld = await mine(no.body.feedback.id);
    expect(withheld.email).toBeNull();
    expect(formatFeedback(withheld)).not.toContain(alice.email);
    expect(formatFeedback(await mine(yes.body.feedback.id))).toContain(`may email: ${bob.email}`);
  });

  it("changes the status and replies, and the student sees both", async () => {
    const sent = await send(alice, input());
    const id = sent.body.feedback.id as string;

    expect(await replyToFeedback(db, id, "Fixed in the next release.")).toBe(true);
    expect((await list(alice))[0]).toMatchObject({
      status: "seen",
      reply: "Fixed in the next release.",
    });
    expect(await setFeedbackStatus(db, id, "planned")).toBe(true);
    await replyToFeedback(db, id, "Done now.");
    expect((await list(alice))[0]).toMatchObject({ status: "planned", reply: "Done now." });

    expect(await setFeedbackStatus(db, randomUUID(), "done")).toBe(false);
    expect(await replyToFeedback(db, randomUUID(), "?")).toBe(false);
  });

  it("filters by status and kind, newest first", async () => {
    const older = await send(alice, input({ kind: "idea", message: "older" }));
    await send(alice, input({ kind: "like", message: "newer" }));
    const ids = (rows: { message: string }[]) => rows.map((r) => r.message);
    const rows = async (filter: object) =>
      (await listAllFeedback(db, { ...filter, limit: 1000 })).filter((r) =>
        ["older", "newer"].includes(r.message),
      );
    expect(ids(await rows({}))).toEqual(["newer", "older"]);
    expect(ids(await rows({ kind: "idea" }))).toEqual(["older"]);
    await setFeedbackStatus(db, older.body.feedback.id, "done");
    expect(ids(await rows({ status: "new" }))).toEqual(["newer"]);
    expect(ids(await rows({ status: "done", kind: "like" }))).toEqual([]);
  });
});
