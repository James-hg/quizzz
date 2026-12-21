import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { GET as progressGet } from "@/app/api/courses/[courseId]/progress/route";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { createConcept, setQuestionConcepts } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion, updateQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { attempts } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;
let setId: string;
const q: string[] = [];

const content = (prompt: string, accepted: string) => ({
  type: "short_answer" as const,
  prompt,
  accepted: [accepted],
  caseSensitive: false,
});

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "CS", subject: "CS", language: "python" }))
    .id;
  setId = (await createQuestionSet(db, alice.id, courseId, "Week 1")).id;
  const topic = (
    await createConcept(db, alice.id, courseId, {
      name: "Lists",
      description: "",
      methodTags: [],
    })
  ).id;
  for (const [prompt, answer] of [
    ["First?", "one"],
    ["Second?", "two"],
    ["Third?", "three"],
  ] as const) {
    const made = await createQuestion(db, alice.id, setId, content(prompt, answer), true);
    await setQuestionConcepts(db, alice.id, made.id, [{ conceptId: topic, role: "primary" }]);
    q.push(made.id);
  }
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const progress = (as: TestUser | null = alice) =>
  call(progressGet, "/x", as, { params: { courseId } });

describe("course progress", () => {
  it("shows untested questions before any practice", async () => {
    const res = await progress();
    expect(res.status).toBe(200);
    expect(res.body.overall).toMatchObject({ questions: 3, states: { not_practiced: 3 } });
    expect(res.body.topics).toMatchObject([{ name: "Lists", questions: 3 }]);
    expect(res.body).toMatchObject({ original: 3, generated: 0, untagged: 0 });
  });

  it("derives states from attempts and recomputes when an answer key changes", async () => {
    const started = await call(sessionsPost, "/x", alice, {
      body: { questionSetId: setId, mode: "quiz" },
    });
    const sessionId = started.body.session.id;
    for (const [questionId, text] of [
      [q[0]!, "one"],
      [q[1]!, "wrong"],
    ] as const) {
      await call(answerPost, "/x", alice, {
        body: { questionId, response: { kind: "text", text }, idempotencyKey: randomUUID() },
        params: { sessionId },
      });
    }
    const before = (await progress()).body;
    expect(before.overall.states).toMatchObject({
      independent: 1,
      with_support: 1,
      not_practiced: 1,
    });
    expect(before.types).toMatchObject([{ type: "short_answer", independent: 1 }]);

    // A reworded question keeps its history; a different answer does not.
    await updateQuestion(db, alice.id, q[0]!, { prompt: "First one?", approve: true });
    expect((await progress()).body.overall.states.independent).toBe(1);
    await updateQuestion(db, alice.id, q[0]!, { accepted: ["uno"], approve: true });
    const after = (await progress()).body;
    expect(after.overall).toMatchObject({ independent: 0, outdated: 1 });
    expect(after.topics[0].states).toMatchObject({ independent: 0, not_practiced: 2 });
    // Nothing was deleted to do that.
    expect(await db.select().from(attempts).where(eq(attempts.userId, alice.id))).toHaveLength(2);
  });

  it("is private to the owner", async () => {
    expect((await progress(bob)).status).toBe(404);
    expect((await progress(null)).status).toBe(401);
  });
});
