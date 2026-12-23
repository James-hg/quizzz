import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as completePost } from "@/app/api/lessons/[lessonId]/complete/route";
import { POST as resolvePost } from "@/app/api/lessons/[lessonId]/predictions/[predictionId]/resolve/route";
import { PUT as predictPut } from "@/app/api/lessons/[lessonId]/predictions/[predictionId]/route";
import { GET as lessonGet } from "@/app/api/lessons/[lessonId]/route";
import { POST as lessonPost } from "@/app/api/lessons/route";
import { createConcept, setQuestionConcepts } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion, deleteQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import {
  attempts,
  conceptEvidence,
  questionSourceLinks,
  questions,
  reviewStates,
  sourceDocuments,
  sourceSegments,
  studySessions,
} from "@/server/db/schema";
import { startOrResumeCourseSession } from "@/server/sessions/course-session";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { dueChecks } from "./service";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;
let topicId: string;
let bareTopicId: string;
const linked: string[] = [];
let unlinked: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "CS", subject: "CS", language: "python" }))
    .id;
  const setId = (await createQuestionSet(db, alice.id, courseId, "Week 1")).id;
  const topic = async (name: string) =>
    (await createConcept(db, alice.id, courseId, { name, description: "", methodTags: [] })).id;
  topicId = await topic("Slicing");
  bareTopicId = await topic("Recursion");

  const [doc] = await db
    .insert(sourceDocuments)
    .values({
      ownerId: alice.id,
      courseId,
      filename: "notes.md",
      mimeType: "text/markdown",
      sizeBytes: 1,
      storageKey: `k-${randomUUID()}`,
      sha256: randomUUID(),
    })
    .returning();
  const [segment] = await db
    .insert(sourceSegments)
    .values({
      sourceDocumentId: doc!.id,
      ordinal: 0,
      kind: "paragraph",
      text: "A slice stops before its end index.",
      anchor: { paragraphIndex: 0 },
    })
    .returning();

  const make = async (prompt: string, answer: string) => {
    const made = await createQuestion(
      db,
      alice.id,
      setId,
      { type: "short_answer", prompt, accepted: [answer], caseSensitive: false },
      true,
    );
    await setQuestionConcepts(db, alice.id, made.id, [{ conceptId: topicId, role: "primary" }]);
    return made.id;
  };
  linked.push(await make("What is 'abcd'[1:3]?", "bc"));
  linked.push(await make("What is 'abcd'[:2]?", "ab"));
  unlinked = await make("What is 'abcd'[3:]?", "d");
  for (const id of linked) {
    const [q] = await db.select().from(questions).where(eq(questions.id, id));
    await db.insert(questionSourceLinks).values({
      questionRevisionId: q!.currentRevisionId!,
      sourceSegmentId: segment!.id,
      relationship: "evidence",
    });
  }
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const start = (conceptId: string, as: TestUser | null = alice) =>
  call(lessonPost, "/x", as, { method: "POST", body: { conceptId } });
const read = (lessonId: string, as: TestUser = alice) =>
  call(lessonGet, "/x", as, { params: { lessonId } });
const predict = (lessonId: string, predictionId: string, body: unknown, as = alice) =>
  call(predictPut, "/x", as, { method: "PUT", body, params: { lessonId, predictionId } });
const resolve = (lessonId: string, predictionId: string, as = alice) =>
  call(resolvePost, "/x", as, { method: "POST", params: { lessonId, predictionId } });
const complete = (lessonId: string, as = alice) =>
  call(completePost, "/x", as, { method: "POST", params: { lessonId } });

const scored = async () => ({
  attempts: await db.select().from(attempts).where(eq(attempts.userId, alice.id)),
  reviews: await db.select().from(reviewStates).where(eq(reviewStates.userId, alice.id)),
  evidence: await db.select().from(conceptEvidence).where(eq(conceptEvidence.userId, alice.id)),
});

describe("learn a topic", () => {
  it("is unavailable without material, and says so", async () => {
    const res = await start(bareTopicId);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ available: false });
    expect(res.body.reason).toMatch(/came from your own files/);
  });

  it("runs predictions, material and resolution without touching any scored data", async () => {
    const first = await start(topicId);
    expect(first.status).toBe(201);
    const lesson = first.body.lesson;
    // Only questions with a linked passage, and neither answers nor material yet.
    expect(
      lesson.predictions.map((p: { question: { questionId: string } }) => p.question.questionId),
    ).toEqual(linked);
    expect(lesson).toMatchObject({ phase: "predicting", material: [] });
    expect(JSON.stringify(lesson)).not.toContain('"bc"');
    expect((await start(topicId)).status).toBe(200);

    const [p1, p2] = lesson.predictions;
    expect((await resolve(lesson.id, p1.id)).body.error.code).toBe("predictions_open");
    expect((await complete(lesson.id)).body.error.code).toBe("predictions_unresolved");

    await predict(lesson.id, p1.id, {
      answer: "predicted",
      response: { kind: "text", text: "bcd" },
    });
    // A second answer to the same prediction changes nothing.
    await predict(lesson.id, p1.id, { answer: "skipped" });
    const after = await predict(lesson.id, p2.id, { answer: "unsure" });
    expect(after.body.lesson).toMatchObject({ phase: "learning" });
    expect(after.body.lesson.material[0]).toMatchObject({
      text: "A slice stops before its end index.",
      filename: "notes.md",
    });
    expect(after.body.lesson.predictions[0]).toMatchObject({
      answer: "predicted",
      resolution: null,
    });

    // Every attempted prediction has to be resolved.
    const r1 = await resolve(lesson.id, p1.id);
    expect(r1.body.lesson.predictions[0].resolution).toMatchObject({
      correctAnswer: { accepted: ["bc"] },
      matched: "incorrect",
    });
    expect((await complete(lesson.id)).status).toBe(409);
    await resolve(lesson.id, p2.id);
    const done = await complete(lesson.id);
    expect(done.body.lesson.phase).toBe("completed");

    expect(await scored()).toEqual({ attempts: [], reviews: [], evidence: [] });

    // The later check is scheduled, and due only after its date.
    const due = new Date(done.body.lesson.checkDueAt);
    expect(due.getTime() - Date.now()).toBeGreaterThan(86_400_000);
    expect(await dueChecks(db, alice.id, courseId)).toEqual([]);
    const later = new Date(due.getTime() + 1000);
    expect(await dueChecks(db, alice.id, courseId, later)).toEqual([
      { conceptId: topicId, topic: "Slicing" },
    ]);
  });

  it("starts focused practice away from what was just shown, and that is the check", async () => {
    const soon = new Date(Date.now() + 60_000);
    const started = await startOrResumeCourseSession(
      db,
      alice.id,
      { courseId, mode: "learn", topicId, timeBudgetMinutes: 10 },
      soon,
    );
    if ("limitation" in started) throw new Error("unexpected");
    const [row] = await db
      .select()
      .from(studySessions)
      .where(eq(studySessions.id, started.session.id));
    expect(row!.itemOrder).toEqual([unlinked]);

    await startOrResumeCourseSession(
      db,
      alice.id,
      { courseId, mode: "learn", topicId, timeBudgetMinutes: 10 },
      new Date(Date.now() + 10 * 86_400_000),
    );
    expect(await dueChecks(db, alice.id, courseId, new Date(Date.now() + 20 * 86_400_000))).toEqual(
      [],
    );
  });

  it("keeps a question that was predicted", async () => {
    await expect(deleteQuestion(db, alice.id, linked[0]!)).rejects.toMatchObject({
      code: "has_history",
    });
  });

  it("answers 404 to another user and 401 when signed out", async () => {
    const lesson = (await start(topicId)).body.lesson;
    const id = lesson.predictions[0].id;
    expect((await start(topicId, bob)).status).toBe(404);
    expect((await read(lesson.id, bob)).status).toBe(404);
    expect((await predict(lesson.id, id, { answer: "skipped" }, bob)).status).toBe(404);
    expect((await resolve(lesson.id, id, bob)).status).toBe(404);
    expect((await complete(lesson.id, bob)).status).toBe(404);
    expect((await start(topicId, null)).status).toBe(401);
  });
});
