import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as completePost } from "@/app/api/sessions/[sessionId]/complete/route";
import { GET as resultsGet } from "@/app/api/sessions/[sessionId]/results/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import type { QuestionContent } from "@/lib/schemas";
import { createConcept, createContrast, setQuestionConcepts } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { attempts, studySessions } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;
let setId: string;
let loops: string;
let recursion: string;
const loopIds: string[] = [];
const recursionIds: string[] = [];

const CLUE = "A loop repeats in place; recursion calls itself on a smaller input.";

const mcq = (prompt: string): QuestionContent => ({
  type: "mcq_single",
  prompt,
  options: [
    { id: "a", text: "No" },
    { id: "b", text: "Yes" },
  ],
  correctOptionIds: ["b"],
});

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "CS", subject: "CS", language: "python" }))
    .id;
  setId = (await createQuestionSet(db, alice.id, courseId, "Week 1")).id;
  const topic = async (name: string) =>
    (await createConcept(db, alice.id, courseId, { name, description: "", methodTags: [] })).id;
  loops = await topic("Loops");
  recursion = await topic("Recursion");
  await createContrast(db, alice.id, courseId, {
    conceptAId: loops,
    conceptBId: recursion,
    distinguishingClue: CLUE,
  });
  for (const [ids, concept, label] of [
    [loopIds, loops, "loop"],
    [recursionIds, recursion, "recursion"],
  ] as const) {
    for (let i = 0; i < 3; i++) {
      const q = await createQuestion(db, alice.id, setId, mcq(`${label} question ${i}`), true);
      await setQuestionConcepts(db, alice.id, q.id, [{ conceptId: concept, role: "primary" }]);
      ids.push(q.id);
    }
  }
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const start = (body: object, as: TestUser | null = alice) =>
  call(sessionsPost, "/api/sessions", as, {
    body: { courseId, timeBudgetMinutes: 10, ...body },
  });
const answer = (sessionId: string, body: object) =>
  call(answerPost, "/x", alice, {
    body: {
      response: { kind: "options", selectedOptionIds: ["b"] },
      idempotencyKey: randomUUID(),
      ...body,
    },
    params: { sessionId },
  });

/** Answers one question on each topic in ordinary practice, which is the exposure mixing needs. */
async function expose() {
  const quiz = await call(sessionsPost, "/api/sessions", alice, {
    body: { questionSetId: setId, mode: "quiz" },
  });
  const sessionId = quiz.body.session.id as string;
  for (const questionId of [loopIds[0]!, recursionIds[0]!]) {
    expect((await answer(sessionId, { questionId })).status).toBe(201);
  }
}

describe("mixed practice", () => {
  it("says there is not enough variety before the topics have been practised, and creates nothing", async () => {
    const res = await start({ mode: "mixed" });
    expect(res.status).toBe(200);
    expect(res.body.limitation).toBe("not_enough_variety");
    expect(res.body.details.reasons.join(" ")).toMatch(/first/);
    expect(res.body.session).toBeUndefined();
    const rows = await db
      .select()
      .from(studySessions)
      .where(and(eq(studySessions.userId, alice.id), eq(studySessions.mode, "mixed")));
    expect(rows).toEqual([]);
  });

  it("alternates the contrasted topics, asks for the method, and grades it apart from the answer", async () => {
    await expose();
    const res = await start({ mode: "mixed" });
    expect(res.status).toBe(201);
    const session = res.body.session;
    const sessionId = session.id as string;
    const [row] = await db.select().from(studySessions).where(eq(studySessions.id, sessionId));
    const sides = row!.itemOrder.map((id) => row!.itemMeta[id]!.conceptId);
    expect(sides.length).toBeGreaterThanOrEqual(4);
    for (let i = 0; i + 1 < sides.length; i += 2) expect(sides[i]).not.toBe(sides[i + 1]);

    // The first question asks; nothing says which of the two is right, and no clue is shown.
    const current = session.current;
    expect(current.methodChoice.options.map((o: { name: string }) => o.name)).toEqual([
      "Loops",
      "Recursion",
    ]);
    expect(JSON.stringify(session)).not.toContain(CLUE);
    expect(JSON.stringify(session.current)).not.toMatch(/askMethod|clue|methodCorrect/);
    const right = row!.itemMeta[current.questionId]!.conceptId;
    const wrong = right === loops ? recursion : loops;

    const missing = await answer(sessionId, { questionId: current.questionId });
    expect(missing.status).toBe(400);
    const unknown = await answer(sessionId, {
      questionId: current.questionId,
      methodChoice: randomUUID(),
    });
    expect(unknown.status).toBe(400);

    // Wrong method, right answer.
    const first = await answer(sessionId, {
      questionId: current.questionId,
      methodChoice: wrong,
    });
    expect(first.status).toBe(201);
    expect(first.body.result).toMatchObject({
      outcome: "correct",
      contrast: { clue: CLUE, conceptId: right, chosenConceptId: wrong, methodCorrect: false },
    });

    // The second question does not ask, so a pick is refused; a wrong answer is an execution error.
    const second = row!.itemOrder[1]!;
    expect((await answer(sessionId, { questionId: second, methodChoice: loops })).status).toBe(400);
    const missed = await answer(sessionId, {
      questionId: second,
      response: { kind: "options", selectedOptionIds: ["a"] },
    });
    expect(missed.body.result.contrast).toMatchObject({ clue: CLUE, methodCorrect: null });

    const stored = await db.select().from(attempts).where(eq(attempts.sessionId, sessionId));
    const byQuestion = new Map(stored.map((a) => [a.questionId, a]));
    expect(byQuestion.get(current.questionId)).toMatchObject({
      gradingOutcome: "correct",
      errorKind: "method_selection",
      chosenConceptId: wrong,
    });
    expect(byQuestion.get(second)).toMatchObject({
      gradingOutcome: "incorrect",
      errorKind: "execution",
      chosenConceptId: null,
    });

    await call(completePost, "/x", alice, { method: "POST", params: { sessionId } });
    const results = await call(resultsGet, "/x", alice, { params: { sessionId } });
    expect(results.body.results.method).toEqual({ asked: 1, correct: 0 });
  });

  it("records no method pick outside mixed practice", async () => {
    const quiz = await call(sessionsPost, "/api/sessions", alice, {
      body: { questionSetId: setId, mode: "quiz" },
    });
    const res = await answer(quiz.body.session.id, {
      questionId: loopIds[1]!,
      methodChoice: loops,
    });
    expect(res.status).toBe(400);
  });
});

describe("focused practice", () => {
  it("asks only the picked topic, and another topic ends the previous focused session", async () => {
    const first = await start({ mode: "learn", topicId: loops });
    expect(first.status).toBe(201);
    const ids = first.body.session.items.map((i: { questionId: string }) => i.questionId);
    expect([...ids].sort()).toEqual([...loopIds].sort());
    expect(first.body.session.current.methodChoice).toBeUndefined();
    expect((await start({ mode: "learn", topicId: loops })).body.session.id).toBe(
      first.body.session.id,
    );

    const other = await start({ mode: "learn", topicId: recursion });
    expect(other.status).toBe(201);
    expect(other.body.session.id).not.toBe(first.body.session.id);
    const [old] = await db
      .select()
      .from(studySessions)
      .where(eq(studySessions.id, first.body.session.id));
    expect(old!.state).toBe("abandoned");
  });

  it("answers 404 for another user's course or topic", async () => {
    expect((await start({ mode: "learn", topicId: loops }, bob)).status).toBe(404);
    expect((await start({ mode: "mixed" }, bob)).status).toBe(404);
    expect((await start({ mode: "learn", topicId: randomUUID() })).status).toBe(404);
    expect((await start({ mode: "learn" })).status).toBe(400);
  });
});
