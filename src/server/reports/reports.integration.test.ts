import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as overridePost } from "@/app/api/attempts/[attemptId]/override/route";
import { GET as progressGet } from "@/app/api/courses/[courseId]/progress/route";
import { GET as queueGet } from "@/app/api/courses/[courseId]/review-queue/route";
import { POST as reportPost } from "@/app/api/questions/[questionId]/reports/route";
import { POST as resolvePost } from "@/app/api/reports/[reportId]/resolve/route";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { GET as resultsGet } from "@/app/api/sessions/[sessionId]/results/route";
import { POST as completePost } from "@/app/api/sessions/[sessionId]/complete/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { createConcept, setQuestionConcepts } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import {
  createQuestion,
  deleteQuestion,
  setQuestionStatus,
  updateQuestion,
} from "@/server/content/questions";
import { getDb } from "@/server/db";
import { attempts, conceptEvidence, questions, reviewStates } from "@/server/db/schema";
import { rebuildSchedule } from "@/server/scheduler/repository";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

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

async function setUp() {
  const courseId = (
    await createCourse(db, alice.id, { title: "CS", subject: "CS", language: "python" })
  ).id;
  const setId = (await createQuestionSet(db, alice.id, courseId, "Week 1")).id;
  const topicId = (
    await createConcept(db, alice.id, courseId, {
      name: "Lists",
      description: "",
      methodTags: [],
    })
  ).id;
  const ids: string[] = [];
  for (const [prompt, answer] of [
    ["First?", "one"],
    ["Second?", "two"],
  ] as const) {
    const made = await createQuestion(
      db,
      alice.id,
      setId,
      { type: "short_answer", prompt, accepted: [answer], caseSensitive: false },
      true,
    );
    await setQuestionConcepts(db, alice.id, made.id, [{ conceptId: topicId, role: "primary" }]);
    ids.push(made.id);
  }
  return { courseId, setId, topicId, ids };
}

const startSet = async (questionSetId: string, mode: string = "quiz") =>
  (await call(sessionsPost, "/x", alice, { body: { questionSetId, mode } })).body.session;

const answer = (sessionId: string, questionId: string, text: string) =>
  call(answerPost, "/x", alice, {
    body: { questionId, response: { kind: "text", text }, idempotencyKey: randomUUID() },
    params: { sessionId },
  });

const end = (sessionId: string) =>
  call(completePost, "/x", alice, { method: "POST", body: {}, params: { sessionId } });

const report = (questionId: string, as: TestUser | null = alice) =>
  call(reportPost, "/x", as, {
    method: "POST",
    body: { reason: "wrong_answer", details: "It says one." },
    params: { questionId },
  });

const resolve = (reportId: string, action: string, as = alice) =>
  call(resolvePost, "/x", as, { method: "POST", body: { action }, params: { reportId } });

const override = (attemptId: string, outcome: string, as = alice) =>
  call(overridePost, "/x", as, {
    method: "POST",
    body: { outcome, reason: "My answer means the same." },
    params: { attemptId },
  });

const schedule = async (questionId: string) =>
  (
    await db
      .select()
      .from(reviewStates)
      .where(and(eq(reviewStates.userId, alice.id), eq(reviewStates.questionId, questionId)))
  )[0];

describe("reporting a question", () => {
  it("takes it out of practice until the owner resolves it, keeping past answers", async () => {
    const { courseId, setId, ids } = await setUp();
    const first = await startSet(setId);
    await answer(first.id, ids[0]!, "nope");

    const res = await report(ids[0]!);
    expect(res.status).toBe(201);
    expect((await report(ids[0]!)).status).toBe(200);
    await end(first.id);
    const next = await startSet(setId);
    expect(next.items.map((i: { questionId: string }) => i.questionId)).toEqual([ids[1]]);
    expect(await db.select().from(attempts).where(eq(attempts.questionId, ids[0]!))).toHaveLength(
      1,
    );

    await expect(setQuestionStatus(db, alice.id, ids[0]!, "active")).rejects.toMatchObject({
      code: "reported",
    });
    await expect(deleteQuestion(db, alice.id, ids[0]!)).rejects.toMatchObject({
      code: "has_history",
    });
    const queue = await call(queueGet, "/x", alice, { params: { courseId } });
    expect(queue.body.reports).toMatchObject([
      { questionId: ids[0], reason: "wrong_answer", edited: false },
    ]);

    const reportId = res.body.report.id;
    expect((await resolve(reportId, "fixed")).body.error.code).toBe("not_changed");
    await updateQuestion(db, alice.id, ids[0]!, { accepted: ["uno"], approve: true });
    expect((await resolve(reportId, "fixed")).body.report.status).toBe("fixed");
    const [row] = await db.select().from(questions).where(eq(questions.id, ids[0]!));
    expect(row!.status).toBe("active");
  });

  it("drops it from a running session, and dismissing puts it back", async () => {
    const { setId, ids } = await setUp();
    const session = await startSet(setId);
    const res = await report(ids[0]!);
    const dropped = await answer(session.id, ids[0]!, "one");
    expect(dropped.status).not.toBe(201);
    expect((await answer(session.id, ids[1]!, "two")).status).toBe(201);
    expect((await resolve(res.body.report.id, "dismiss")).body.report.status).toBe("dismissed");
    const [row] = await db.select().from(questions).where(eq(questions.id, ids[0]!));
    expect(row!.status).toBe("active");
  });

  it("is private to the owner", async () => {
    const { ids } = await setUp();
    expect((await report(ids[0]!, bob)).status).toBe(404);
    expect((await report(ids[0]!, null)).status).toBe(401);
    const mine = await report(ids[0]!);
    expect((await resolve(mine.body.report.id, "dismiss", bob)).status).toBe(404);
  });
});

describe("disputing a grade", () => {
  it("is recorded beside the answer and moves the schedule and evidence", async () => {
    const { courseId, setId, topicId, ids } = await setUp();
    const session = await startSet(setId);
    const given = await answer(session.id, ids[0]!, "uno");
    const attemptId = given.body.result.attemptId;
    expect((await override(attemptId, "correct")).body.error.code).toBe("session_in_progress");
    await end(session.id);
    expect((await schedule(ids[0]!))!.lastIndependentSuccessAt).toBeNull();

    expect((await override(attemptId, "correct", bob)).status).toBe(404);
    expect((await override(attemptId, "incorrect")).body.error.code).toBe("same_outcome");
    expect((await override(attemptId, "correct")).status).toBe(201);
    expect((await override(attemptId, "correct")).status).toBe(200);
    expect((await override(attemptId, "incorrect")).body.error.code).toBe("already_overridden");

    // The answer and its grade are untouched.
    const [stored] = await db.select().from(attempts).where(eq(attempts.id, attemptId));
    expect(stored).toMatchObject({ gradingOutcome: "incorrect", isCorrect: false });
    const state = await schedule(ids[0]!);
    expect(state!.lastIndependentSuccessAt).not.toBeNull();
    expect(state!.lapses).toBe(0);
    const [evidence] = await db
      .select()
      .from(conceptEvidence)
      .where(and(eq(conceptEvidence.userId, alice.id), eq(conceptEvidence.conceptId, topicId)));
    expect(evidence).toMatchObject({ independentCorrect: 1, assistedCorrect: 0 });

    const results = await call(resultsGet, "/x", alice, { params: { sessionId: session.id } });
    expect(results.body.results.firstPass).toMatchObject({ independentCorrect: 1, incorrect: 0 });
    expect(results.body.results.answers[0]).toMatchObject({
      outcome: "correct",
      override: { reason: "My answer means the same." },
      canOverride: false,
    });
    const progress = await call(progressGet, "/x", alice, { params: { courseId } });
    expect(progress.body.overall.states.independent).toBe(1);
  });

  it("rebuilds the same schedule that answering produced", async () => {
    const { setId, ids } = await setUp();
    const session = await startSet(setId);
    await answer(session.id, ids[0]!, "one");
    const before = await schedule(ids[0]!);
    await db.transaction((tx) => rebuildSchedule(tx as unknown as typeof db, alice.id, ids[0]!));
    const after = await schedule(ids[0]!);
    expect({ ...after, id: null, updatedAt: null }).toEqual({
      ...before,
      id: null,
      updatedAt: null,
    });
  });

  it("is not allowed for practice exams", async () => {
    const { courseId } = await setUp();
    const exam = (
      await call(sessionsPost, "/x", alice, {
        body: { courseId, mode: "exam", timeBudgetMinutes: 20 },
      })
    ).body.session;
    const first = exam.items[0].questionId;
    const given = await answer(exam.id, first, "zzz");
    await end(exam.id);
    const res = await override(given.body.result.attemptId, "correct");
    expect(res.body.error.code).toBe("override_not_allowed");
  });
});
