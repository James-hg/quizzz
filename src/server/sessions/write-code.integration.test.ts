import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as completePost } from "@/app/api/sessions/[sessionId]/complete/route";
import { GET as resultsGet } from "@/app/api/sessions/[sessionId]/results/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { POST as questionsPost } from "@/app/api/question-sets/[setId]/questions/route";
import { questionContentSchema } from "@/lib/schemas";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { attempts, questionRevisions, reviewStates } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

/** WP-C7: write-code exercises through the real API. */

const db = getDb();
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const SOLUTION = "def add(a, b):\n    return a + b";
const CONTENT = {
  type: "write_code",
  prompt: "Write add(a, b) so it returns the sum.",
  language: "python",
  starterCode: "def add(a, b):\n    pass",
  solution: SOLUTION,
  tests: [
    { id: "t1", name: "1 + 2", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
    {
      id: "t2",
      name: "negatives",
      kind: "call",
      functionName: "add",
      args: [-1, -1],
      expected: -2,
    },
  ],
  referenceCheck: { passedTestIds: ["t1", "t2"], runnerVersion: "test" },
};

async function codeSet(content: Record<string, unknown> = {}, courseId?: string) {
  const course = courseId
    ? { id: courseId }
    : await createCourse(db, alice.id, { title: `CS ${randomUUID()}`, subject: "Intro" });
  const set = await createQuestionSet(db, alice.id, course.id, "Code");
  const parsed = questionContentSchema.parse({ ...CONTENT, ...content });
  const question = await createQuestion(db, alice.id, set.id, parsed, true);
  return { course, set, question };
}

const start = (body: Record<string, unknown>, as: TestUser = alice) =>
  call(sessionsPost, "/api/x", as, { body });
const answer = (
  sessionId: string,
  questionId: string,
  results: { testId: string; passed: boolean }[],
  key = `wc-${randomUUID()}`,
) =>
  call(answerPost, "/api/x", alice, {
    body: {
      questionId,
      pass: 1,
      response: {
        kind: "code_run",
        code: "def add(a, b):\n    return a + b",
        results,
        runnerVersion: "test",
      },
      idempotencyKey: key,
    },
    params: { sessionId },
  });
const PASS = [
  { testId: "t1", passed: true },
  { testId: "t2", passed: true },
];

describe("write code in practice", () => {
  it("shows the starter code and tests but never the reference solution before answering", async () => {
    const { set } = await codeSet();
    const res = await start({ questionSetId: set.id });
    expect(res.status).toBe(201);
    const current = res.body.session.current;
    expect(current.type).toBe("write_code");
    expect(current.writeCode).toMatchObject({
      language: "python",
      starterCode: "def add(a, b):\n    pass",
      runnable: true,
    });
    expect(current.writeCode.tests).toHaveLength(2);
    expect(res.text).not.toContain("return a + b");
    expect(res.text).not.toMatch(/"solution"|answerKey|correctAnswer|reference/);
  });

  it("stores a passing run as self-checked practice, never scored, and then shows the solution", async () => {
    const { set, question } = await codeSet();
    const { body } = await start({ questionSetId: set.id });
    const res = await answer(body.session.id, question.id, PASS);
    expect(res.status).toBe(201);
    expect(res.body.result).toMatchObject({
      outcome: "correct",
      checkedBy: "self",
      correctAnswer: { kind: "reference", solution: SOLUTION },
    });

    const [row] = await db
      .select()
      .from(attempts)
      .where(and(eq(attempts.sessionId, body.session.id), eq(attempts.questionId, question.id)));
    expect(row).toMatchObject({ activityRole: "practice", checkedBy: "self", pass: 1 });
    // Not scored evidence: nothing was scheduled for review and no success was recorded.
    const states = await db
      .select()
      .from(reviewStates)
      .where(and(eq(reviewStates.userId, alice.id), eq(reviewStates.questionId, question.id)));
    for (const state of states) {
      expect(state).toMatchObject({
        state: "new",
        nextDueAt: null,
        lastIndependentSuccessAt: null,
        lastAttemptId: null,
      });
    }
  });

  it("grades any failed test as incorrect and never asks it a second time", async () => {
    const { set, question } = await codeSet();
    const { body } = await start({ questionSetId: set.id });
    const res = await answer(body.session.id, question.id, [
      { testId: "t1", passed: true },
      { testId: "t2", passed: false },
    ]);
    expect(res.body.result.outcome).toBe("incorrect");
    expect(res.body.requeued).toBe(false);
    // The reference solution is shown even though the answer was wrong: it cannot be retried.
    expect(res.body.result.correctAnswer.kind).toBe("reference");
  });

  it("refuses a report that does not cover every test, or names an unknown one", async () => {
    const { set, question } = await codeSet();
    const { body } = await start({ questionSetId: set.id });
    const missing = await answer(body.session.id, question.id, [{ testId: "t1", passed: true }]);
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe("invalid_response");
    const unknown = await answer(body.session.id, question.id, [
      { testId: "t1", passed: true },
      { testId: "zz", passed: true },
    ]);
    expect(unknown.status).toBe(400);
  });

  it("is idempotent: a retry with the same key returns the stored attempt", async () => {
    const { set, question } = await codeSet();
    const { body } = await start({ questionSetId: set.id });
    const key = `wc-${randomUUID()}`;
    const first = await answer(body.session.id, question.id, PASS, key);
    const again = await answer(body.session.id, question.id, PASS, key);
    expect(again.body.replayed).toBe(true);
    expect(again.body.result.attemptId).toBe(first.body.result.attemptId);
    expect(again.body.result.checkedBy).toBe("self");
    const rows = await db.select().from(attempts).where(eq(attempts.sessionId, body.session.id));
    expect(rows).toHaveLength(1);
  });

  it("counts it apart from scored answers in the results", async () => {
    const { set, question } = await codeSet();
    const { body } = await start({ questionSetId: set.id });
    await answer(body.session.id, question.id, PASS);
    await call(completePost, "/api/x", alice, { params: { sessionId: body.session.id } });
    const results = await call(resultsGet, "/api/x", alice, {
      params: { sessionId: body.session.id },
    });
    expect(results.body.results.firstPass).toMatchObject({
      answered: 1,
      independentCorrect: 0,
      assistedCorrect: 0,
      selfChecked: 1,
      selfCheckedCorrect: 1,
    });
  });
});

describe("saving write-code exercises", () => {
  it("refuses a runnable exercise whose solution has not passed every test in the runner", async () => {
    const course = await createCourse(db, alice.id, { title: `CS ${randomUUID()}`, subject: "I" });
    const set = await createQuestionSet(db, alice.id, course.id, "Code");
    const { referenceCheck: _skipped, ...unchecked } = CONTENT;
    void _skipped;
    const none = await call(questionsPost, "/api/x", alice, {
      body: unchecked,
      params: { setId: set.id },
    });
    expect(none.status).toBe(400);
    const partial = await call(questionsPost, "/api/x", alice, {
      body: { ...CONTENT, referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" } },
      params: { setId: set.id },
    });
    expect(partial.status).toBe(400);
    const ok = await call(questionsPost, "/api/x", alice, {
      body: { ...CONTENT, approve: true },
      params: { setId: set.id },
    });
    expect(ok.status).toBe(201);
  });

  it("records when and with which runner the solution last passed", async () => {
    const { question } = await codeSet();
    const [rev] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.questionId, question.id));
    expect(rev!.exercise).toMatchObject({ referenceChecked: { runnerVersion: "test" } });
    expect(
      Date.parse((rev!.exercise as { referenceChecked: { at: string } }).referenceChecked.at),
    ).not.toBeNaN();
  });
});

describe("where write-code exercises are offered", () => {
  it("keeps exercises in a language that cannot run yet out of sessions", async () => {
    const { set } = await codeSet({
      language: "java",
      solution: "class A {}",
      starterCode: "",
      tests: [{ id: "t1", name: "prints 1", kind: "io", expected: "1" }],
      referenceCheck: undefined,
    });
    const res = await start({ questionSetId: set.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("no_playable_questions");
  });

  const C_EXERCISE = {
    language: "c",
    solution: '#include <stdio.h>\nint main(void) { puts("1"); }',
    starterCode: "",
    tests: [{ id: "t1", name: "prints 1", kind: "io", expected: "1" }],
    referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" },
  };

  it("offers a checked C exercise in a session", async () => {
    const { set, question } = await codeSet(C_EXERCISE);
    const res = await start({ questionSetId: set.id });
    expect(res.status).toBe(201);
    expect(res.body.session.items.map((i: { questionId: string }) => i.questionId)).toEqual([
      question.id,
    ]);
  });

  it("leaves out an exercise saved before its language could be run", async () => {
    const { set, question } = await codeSet(C_EXERCISE);
    await db
      .update(questionRevisions)
      .set({
        exercise: sql`jsonb_set(${questionRevisions.exercise}, '{referenceChecked}', 'null')`,
      })
      .where(eq(questionRevisions.questionId, question.id));
    const res = await start({ questionSetId: set.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("no_playable_questions");
  });

  it("leaves them out of a planned review and a practice exam", async () => {
    const { course, question } = await codeSet();
    const quiz = await createQuestionSet(db, alice.id, course.id, "Quiz");
    const mcq = await createQuestion(
      db,
      alice.id,
      quiz.id,
      {
        type: "mcq_single",
        prompt: "Which structure is first-in first-out?",
        options: [
          { id: "a", text: "A stack" },
          { id: "b", text: "A queue" },
        ],
        correctOptionIds: ["b"],
      },
      true,
    );
    for (const mode of ["exam", "review"] as const) {
      const res = await start({ courseId: course.id, mode, timeBudgetMinutes: 10 });
      expect(res.status).toBeLessThan(300);
      const ids = (res.body.session.items as { questionId: string }[]).map((i) => i.questionId);
      expect(ids).toContain(mcq.id);
      expect(ids).not.toContain(question.id);
      await call(completePost, "/api/x", alice, { params: { sessionId: res.body.session.id } });
    }
  });

  it("is private to its owner", async () => {
    const { set } = await codeSet();
    expect((await start({ questionSetId: set.id }, bob)).status).toBe(404);
  });
});
