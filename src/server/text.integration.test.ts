import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as authPost } from "@/app/api/auth/[...all]/route";
import { POST as conceptsPost } from "@/app/api/courses/[courseId]/concepts/route";
import { POST as importsPost } from "@/app/api/courses/[courseId]/imports/route";
import { POST as setsPost } from "@/app/api/courses/[courseId]/question-sets/route";
import { POST as coursesPost } from "@/app/api/courses/route";
import { DELETE as meDelete, PATCH as mePatch } from "@/app/api/me/route";
import { POST as questionsPost } from "@/app/api/question-sets/[setId]/questions/route";
import { PATCH as questionPatch } from "@/app/api/questions/[questionId]/route";
import { GET as shareGet } from "@/app/api/shared/[code]/route";
import { getDb } from "@/server/db";
import { user } from "@/server/db/schema";
import { authRequest, cookieFrom } from "@/test/auth-helpers";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
let alice: TestUser;
let courseId: string;
const extraUsers: string[] = [];

/** A NUL and half a surrogate pair, which PostgreSQL cannot store, around text it can. */
const BAD = "\u0000\ud800";
const dirty = (text: string) => `${BAD}${text}${BAD}`;

beforeAll(async () => {
  alice = await signUpUser(db);
  const made = await call(coursesPost, "/api/courses", alice, {
    body: { title: "CS", subject: "S" },
  });
  courseId = made.body.course.id;
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, ...extraUsers]);
});

describe("text the database cannot store, sent as JSON", () => {
  it("is removed from courses, sets and topics, keeping emoji", async () => {
    const course = await call(coursesPost, "/api/courses", alice, {
      body: { title: dirty("Loops 😀"), subject: dirty("CS") },
    });
    expect(course.status, course.text).toBe(201);
    expect(course.body.course).toMatchObject({ title: "Loops 😀", subject: "CS" });

    const set = await call(setsPost, "/api/x", alice, {
      body: { title: dirty("Week 1") },
      params: { courseId },
    });
    expect(set.status, set.text).toBe(201);
    expect(set.body.questionSet.title).toBe("Week 1");

    const topic = await call(conceptsPost, "/api/x", alice, {
      body: { name: dirty("Recursion"), description: dirty("Calls itself") },
      params: { courseId },
    });
    expect(topic.status, topic.text).toBe(201);
    expect(topic.body.concept).toMatchObject({ name: "Recursion", description: "Calls itself" });
  });

  it("is removed from questions, including nested values and object keys", async () => {
    const set = await call(setsPost, "/api/x", alice, {
      body: { title: "Code" },
      params: { courseId },
    });
    const made = await call(questionsPost, "/api/x", alice, {
      body: {
        type: "write_code",
        prompt: dirty("Count 👍"),
        explanation: dirty("Because"),
        language: "python",
        solution: dirty("def f(d):\n    return d"),
        tests: [
          {
            id: "t1",
            name: dirty("echo"),
            kind: "call",
            functionName: "f",
            args: [{ [dirty("key")]: dirty("value") }],
            expected: { [dirty("key")]: [dirty("value")] },
          },
        ],
        referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" },
      },
      params: { setId: set.body.questionSet.id },
    });
    expect(made.status, made.text).toBe(201);
    expect(made.body.question).toMatchObject({
      prompt: "Count 👍",
      explanation: "Because",
      exercise: { tests: [{ name: "echo", args: [{ key: "value" }] }] },
    });

    const edited = await call(questionPatch, "/api/x", alice, {
      method: "PATCH",
      body: { prompt: dirty("Count again") },
      params: { questionId: made.body.question.id },
    });
    expect(edited.status, edited.text).toBe(200);
    expect(edited.body.question.prompt).toBe("Count again");
  });

  it("is removed from a profile name", async () => {
    const res = await call(mePatch, "/api/me", alice, {
      method: "PATCH",
      body: { displayName: dirty("Al") },
    });
    expect(res.status, res.text).toBe(200);
    expect(res.body.user).toMatchObject({ displayName: "Al" });
  });

  it("leaves a required field that holds nothing else invalid, not broken", async () => {
    const res = await call(coursesPost, "/api/courses", alice, {
      body: { title: BAD, subject: "S" },
    });
    expect(res.status, res.text).toBe(400);
    expect(res.body.error.code).toBe("validation_error");
  });

  it("finds no share for a code holding such characters", async () => {
    const res = await call(shareGet, "/api/x", alice, { params: { code: "ABCD\u0000EFGHJ" } });
    expect(res.status, res.text).toBe(404);
  });
});

describe("sign-up, sign-in and account routes", () => {
  const post = (path: string, body: unknown, cookie?: string) =>
    authPost(authRequest(path, { body, cookie }));

  it("cleans names and emails, and never changes a password", async () => {
    const email = `${randomUUID()}@example.test`;
    const password = `pass${BAD}word 1`;
    const signedUp = await post("/api/auth/sign-up/email", {
      email,
      password,
      name: dirty("Sam"),
    });
    expect(signedUp.status, await signedUp.clone().text()).toBe(200);
    const [row] = await db.select().from(user).where(eq(user.email, email));
    extraUsers.push(row!.id);
    expect(row!.name).toBe("Sam");

    const signIn = (tried: { email: string; password: string }) =>
      post("/api/auth/sign-in/email", tried);
    expect((await signIn({ email, password })).status).toBe(200);
    expect((await signIn({ email, password: "password 1" })).status).toBe(401);
    expect((await signIn({ email: `${BAD}${email}`, password })).status).toBe(200);

    const cookie = cookieFrom(signedUp);
    const updated = await post("/api/auth/update-user", { name: dirty("Sam K") }, cookie);
    expect(updated.status, await updated.clone().text()).toBe(200);
    const [after] = await db.select().from(user).where(eq(user.id, row!.id));
    expect(after!.name).toBe("Sam K");

    // Deleting the account checks the password exactly as it was typed.
    const wrong = await call(
      meDelete,
      "/api/me",
      { ...alice, cookie },
      {
        method: "DELETE",
        body: { password: "password 1" },
      },
    );
    expect(wrong.status, wrong.text).toBe(403);
    const right = await call(
      meDelete,
      "/api/me",
      { ...alice, cookie },
      {
        method: "DELETE",
        body: { password },
      },
    );
    expect(right.status, right.text).toBe(204);
  });
});

describe("imported files", () => {
  it("survives a long line being cut in the middle of an emoji", async () => {
    // One of the two cuts the 40-character quote in a warning between the halves of a pair.
    const lines = [`A) ${"😀".repeat(40)}`, ``, `A) x${"😀".repeat(40)}`];
    const form = new FormData();
    form.set("file", new File([`${lines.join("\n")}\n`], "notes.md", { type: "text/markdown" }));
    const response = await (importsPost as (r: Request, c: unknown) => Promise<Response>)(
      new Request("http://localhost:3000/api/x", {
        method: "POST",
        headers: { cookie: alice.cookie, origin: "http://localhost:3000" },
        body: form,
      }),
      { params: Promise.resolve({ courseId }) },
    );
    const body = await response.json();
    expect(response.status, JSON.stringify(body)).toBe(201);
    expect(body.import.warnings.map((w: { code: string }) => w.code)).toContain(
      "option_without_question",
    );
  });
});
