import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as followUpPost } from "@/app/api/guided/[activityId]/follow-up/route";
import { GET as activityGet } from "@/app/api/guided/[activityId]/route";
import { POST as stepsPost } from "@/app/api/guided/[activityId]/steps/route";
import { POST as supportPost } from "@/app/api/guided/[activityId]/support/route";
import { POST as guidedPost } from "@/app/api/guided/route";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { createConcept, setQuestionConcepts } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion, deleteQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import {
  attempts,
  conceptEvidence,
  guidedActivities,
  helpEvents,
  reviewStates,
  stepAttempts,
  studySessions,
} from "@/server/db/schema";
import { createSolution } from "@/server/solutions/service";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;
let setId: string;
const q: string[] = [];

const STEPS = [
  { instruction: "Start the total", code: "total = 0", explanation: "Nothing added yet." },
  { instruction: "Go through the items", code: "for x in items:" },
  { instruction: "Add each one", code: "    total += x" },
];

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "CS", subject: "CS", language: "python" }))
    .id;
  setId = (await createQuestionSet(db, alice.id, courseId, "Week 1")).id;
  const topic = (
    await createConcept(db, alice.id, courseId, {
      name: "Accumulator",
      description: "",
      methodTags: [],
    })
  ).id;
  for (const prompt of ["Sum a list", "Count a list", "Join a list"]) {
    const made = await createQuestion(
      db,
      alice.id,
      setId,
      { type: "short_answer", prompt, accepted: ["ok"], caseSensitive: false },
      true,
    );
    await setQuestionConcepts(db, alice.id, made.id, [{ conceptId: topic, role: "primary" }]);
    q.push(made.id);
  }
  await createSolution(db, alice.id, q[1]!, {
    methodLabel: "Loop",
    steps: STEPS.map((s) => ({
      explanation: "",
      alternatives: [],
      sourceSegmentIds: [],
      ...s,
    })),
  });
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const start = (questionId: string, as: TestUser | null = alice) =>
  call(guidedPost, "/x", as, { method: "POST", body: { questionId } });
const view = (activityId: string, as: TestUser = alice) =>
  call(activityGet, "/x", as, { params: { activityId } });
const step = (activityId: string, answer: string, key: string = randomUUID(), as = alice) =>
  call(stepsPost, "/x", as, {
    method: "POST",
    body: { answer, idempotencyKey: key },
    params: { activityId },
  });
const support = (activityId: string, action: string, as = alice) =>
  call(supportPost, "/x", as, { method: "POST", body: { action }, params: { activityId } });
const followUp = (activityId: string, as = alice) =>
  call(followUpPost, "/x", as, { method: "POST", params: { activityId } });

describe("a full fade sequence", () => {
  it("goes from a worked example to less and less support, then an independent question", async () => {
    // Nothing known yet: the whole example is shown.
    const first = await start(q[0]!);
    expect(first.status).toBe(201);
    const a1 = first.body.activity;
    expect(a1).toMatchObject({ level: 0, kind: "worked_example", questionId: q[1] });
    expect(a1.steps.map((s: { code: string }) => s.code)).toEqual(STEPS.map((s) => s.code));
    expect((await support(a1.id, "finish")).body.activity.status).toBe("completed");

    // Success removes support: the last step is now blank, and its code is not sent.
    const a2 = (await start(q[0]!)).body.activity;
    expect(a2).toMatchObject({ level: 1, kind: "faded_example", remaining: 1 });
    expect(a2.steps[2]).toMatchObject({ state: "blank", code: null, explanation: null });
    expect(JSON.stringify(a2)).not.toContain("total += x");

    const wrong = await step(a2.id, "total -= x");
    expect(wrong.body).toMatchObject({ matched: false, activity: { misses: 1 } });
    const key = randomUUID();
    const right = await step(a2.id, "total+=x", key);
    expect(right.body).toMatchObject({ matched: true, activity: { status: "completed" } });
    // A retry of the same submission adds nothing.
    expect((await step(a2.id, "total+=x", key)).body.matched).toBe(true);
    const saved = await db.select().from(stepAttempts).where(eq(stepAttempts.activityId, a2.id));
    expect(saved).toHaveLength(2);

    // One miss is not repeated difficulty: one more step is blank.
    const a3 = (await start(q[0]!)).body.activity;
    expect(a3.level).toBe(2);
    await step(a3.id, "nope");
    await step(a3.id, "still nope");
    const shown = await support(a3.id, "reveal");
    expect(shown.body.activity.steps[1]).toMatchObject({ state: "revealed" });
    expect((await step(a3.id, "total += x")).body.activity.status).toBe("completed");

    // Two misses restore support.
    const a4 = (await start(q[0]!)).body.activity;
    expect(a4.level).toBe(1);
    // The student may ask for less support, before answering anything.
    const faded = await support(a4.id, "fade");
    expect(faded.body.activity).toMatchObject({ level: 2, remaining: 2 });

    // None of this is independent evidence: no attempts, schedule or topic evidence.
    expect(await db.select().from(attempts).where(eq(attempts.userId, alice.id))).toEqual([]);
    expect(await db.select().from(reviewStates).where(eq(reviewStates.userId, alice.id))).toEqual(
      [],
    );
    expect(
      await db.select().from(conceptEvidence).where(eq(conceptEvidence.userId, alice.id)),
    ).toEqual([]);

    // The follow-up is another question, answered without help.
    const next = await followUp(a3.id);
    expect(next.status).toBe(201);
    const session = await call(sessionsPost, "/x", alice, {
      body: { courseId, mode: "learn", topicId: randomUUID(), timeBudgetMinutes: 5 },
    });
    expect(session.status).toBe(404);
    const answered = await call(answerPost, "/x", alice, {
      body: {
        questionId: q[2]!,
        response: { kind: "text", text: "ok" },
        idempotencyKey: randomUUID(),
      },
      params: { sessionId: next.body.sessionId },
    });
    expect(answered.status).toBe(201);
    const [evidence] = await db
      .select()
      .from(conceptEvidence)
      .where(eq(conceptEvidence.userId, alice.id));
    expect(evidence).toMatchObject({ independentCorrect: 1, assistedCorrect: 0 });
  });

  it("will not show the solution of a question that is still waiting for an answer", async () => {
    const quiz = await call(sessionsPost, "/x", alice, {
      body: { questionSetId: setId, mode: "quiz" },
    });
    expect(quiz.status).toBe(201);
    // q[1] is the only question with a solution, and it is pending in the quiz.
    const res = await start(q[0]!);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ available: false });
  });

  it("counts an example opened before answering as help with that question", async () => {
    await createSolution(db, alice.id, q[0]!, {
      methodLabel: "Loop",
      steps: STEPS.map((s) => ({ explanation: "", alternatives: [], sourceSegmentIds: [], ...s })),
    });
    // The quiz above is still live: q[2] is pending, q[0] and q[1] are too, so nothing fits.
    const [quiz] = await db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.userId, alice.id), eq(studySessions.state, "active")));
    await db
      .update(studySessions)
      .set({ itemOrder: [q[2]!] })
      .where(eq(studySessions.id, quiz!.id));

    expect((await start(q[2]!)).status).toBe(201);
    const events = await db.select().from(helpEvents).where(eq(helpEvents.sessionId, quiz!.id));
    expect(events).toMatchObject([
      { questionId: q[2], pass: 1, action: "similar_example", level: "partial_example" },
    ]);
  });

  it("keeps a question that has been used as an example", async () => {
    await expect(deleteQuestion(db, alice.id, q[1]!)).rejects.toMatchObject({
      code: "has_history",
    });
  });

  it("answers 404 to another user and 401 when signed out", async () => {
    const [row] = await db
      .select()
      .from(guidedActivities)
      .where(eq(guidedActivities.userId, alice.id))
      .limit(1);
    expect((await start(q[0]!, bob)).status).toBe(404);
    expect((await view(row!.id, bob)).status).toBe(404);
    expect((await step(row!.id, "x", randomUUID(), bob)).status).toBe(404);
    expect((await support(row!.id, "reveal", bob)).status).toBe(404);
    expect((await followUp(row!.id, bob)).status).toBe(404);
    expect((await start(q[0]!, null)).status).toBe(401);
  });
});
