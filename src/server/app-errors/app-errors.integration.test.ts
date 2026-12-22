import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/errors/route";
import { getDb } from "@/server/db";
import { appErrors } from "@/server/db/schema";
import { handleRoute, notFound } from "@/server/http/errors";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { MAX_GROUPS, MAX_PER_HOUR, mayReport, recordError } from "./record";

process.env.AUTH_RATE_LIMIT_MAX = "1000"; // Other test files sign people up too.
const db = getDb();
let alice: TestUser;
beforeAll(async () => {
  alice = await signUpUser(db);
});
afterAll(async () => {
  await db.delete(appErrors);
  await deleteUsers(db, [alice.id]);
});
beforeEach(async () => {
  await db.delete(appErrors);
});
const rows = () => db.select().from(appErrors);

describe("POST /api/errors", () => {
  const body = { name: "TypeError", message: "boom", stack: "at f (a.js:1:2)" };

  it("needs a signed-in user", async () => {
    const res = await call(POST, "/api/errors", null, { body: { ...body, path: "/" } });
    expect(res.status).toBe(401);
    expect(await rows()).toHaveLength(0);
  });

  it("counts the same crash on two pages of the same kind as one, without saying who", async () => {
    for (let i = 0; i < 2; i++) {
      const res = await call(POST, "/api/errors", alice, {
        body: { ...body, path: `/sessions/${randomUUID()}` },
        headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Firefox/150.0" },
      });
      expect(res.status).toBe(204);
    }
    const [row, ...others] = await rows();
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      source: "browser",
      name: "TypeError",
      message: "boom",
      route: "/sessions/[id]",
      browser: "Firefox 150 on Windows",
      count: 2,
    });
    expect(JSON.stringify(row)).not.toContain(alice.id);
  });

  it("refuses an oversized report", async () => {
    const res = await call(POST, "/api/errors", alice, {
      body: { ...body, message: "x".repeat(3000), path: "/" },
    });
    expect(res.status).toBe(400);
  });
});

describe("limits", () => {
  it("lets one person report only so many in an hour", () => {
    const id = randomUUID();
    const start = Date.now();
    for (let i = 0; i < MAX_PER_HOUR; i++) expect(mayReport(id, start)).toBe(true);
    expect(mayReport(id, start)).toBe(false);
    expect(mayReport(randomUUID(), start)).toBe(true);
    expect(mayReport(id, start + 60 * 60_000)).toBe(true);
  });

  it("drops the oldest when there are too many, and any not seen for 90 days", async () => {
    await db.insert(appErrors).values(
      Array.from({ length: MAX_GROUPS }, (_, i) => ({
        fingerprint: `f${i}`,
        source: "browser" as const,
        name: "Error",
        message: `m${i}`,
        lastSeenAt: new Date(Date.now() - (i + 1) * 60_000),
      })),
    );
    await db.insert(appErrors).values({
      fingerprint: "old",
      source: "server",
      name: "Error",
      message: "old",
      lastSeenAt: sql`now() - interval '91 days'`,
    });
    await recordError(db, { source: "browser", error: new Error("new") });
    const left = await rows();
    expect(left).toHaveLength(MAX_GROUPS);
    const messages = left.map((r) => r.message);
    expect(messages).toContain("new");
    expect(messages).not.toContain(`m${MAX_GROUPS - 1}`);
    expect(messages).not.toContain("old");
  });
});

describe("errors in API routes", () => {
  const run = (error: unknown) =>
    handleRoute(async (request: Request) => {
      void request;
      throw error;
    })(new Request(`http://localhost/api/courses/${randomUUID()}?x=1`, { method: "PATCH" }));

  it("records an unexpected one and answers without its details", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await run(new Error("broken inside"));
    log.mockRestore();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain("broken inside");
    expect(await rows()).toMatchObject([
      { source: "server", message: "broken inside", route: "PATCH /api/courses/[id]", count: 1 },
    ]);
  });

  it("does not record an expected refusal", async () => {
    expect((await run(notFound())).status).toBe(404);
    expect(await rows()).toHaveLength(0);
  });

  it("does not keep the values of a failed query", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await db
      .select()
      .from(appErrors)
      .where(eq(appErrors.id, "private-text"))
      .catch((e: unknown) => e);
    await run(failed);
    log.mockRestore();
    const [row] = await rows();
    expect(row!.message).toMatch(/^Database error 22P02 in: select/);
    expect(JSON.stringify(row)).not.toContain("private-text");
  });
});
