import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq, sql } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { DELETE as meDelete, GET as meGet } from "@/app/api/me/route";
import { POST as exportPost } from "@/app/api/me/export/route";
import { createConcept, setQuestionConcepts } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import * as s from "@/server/db/schema";
import { joinShare, publishSet } from "@/server/sharing/service";
import type { StorageAdapter } from "@/server/storage";
import { LocalStorageAdapter } from "@/server/storage/local";
import { call } from "@/test/api";
import { PNG_BYTES } from "@/test/images";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { deleteAccount, drainFileDeletions, exportAccount } from "./service";
import { OWNED_TABLES, SHARED_TABLES } from "./tables";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let dir: string;
let storage: StorageAdapter;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "quizzz-account-"));
  storage = new LocalStorageAdapter(dir);
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
  await rm(dir, { recursive: true, force: true });
});

async function query(text: ReturnType<typeof sql>): Promise<Record<string, unknown>[]> {
  const result = await db.execute(text);
  return (
    Array.isArray(result) ? result : (result as unknown as { rows: unknown[] }).rows
  ) as Record<string, unknown>[];
}

const rowTexts = async (table: string, where: ReturnType<typeof sql>) =>
  (await query(sql`select t::text as row from ${sql.identifier(table)} as t where ${where}`)).map(
    (r) => r.row as string,
  );

/** At least one row in every table that holds user data. */
async function fill(user: TestUser) {
  const u = user.id;
  const now = new Date();
  const later = new Date(now.getTime() + 60_000);
  const [policy] = await db.select().from(s.schedulerPolicies).limit(1);
  const policyVersion = policy!.version;

  const course = await createCourse(db, u, { title: "CS", subject: "CS", language: "python" });
  const courseId = course.id;
  const setId = (await createQuestionSet(db, u, courseId, "Week 1")).id;
  const made = await createQuestion(
    db,
    u,
    setId,
    { type: "short_answer", prompt: "Say one", accepted: ["one"], caseSensitive: false },
    true,
  );
  const questionId = made.id;
  const [question] = await db.select().from(s.questions).where(eq(s.questions.id, questionId));
  const revisionId = question!.currentRevisionId!;
  const concept = async (name: string) =>
    (await createConcept(db, u, courseId, { name, description: "", methodTags: [] })).id;
  const conceptId = await concept("A");
  const [first, second] = [conceptId, await concept("B")].sort();
  await setQuestionConcepts(db, u, questionId, [{ conceptId, role: "primary" }]);
  await db.insert(s.conceptContrasts).values({
    courseId,
    conceptAId: first!,
    conceptBId: second!,
    distinguishingClue: "order",
  });
  await db.insert(s.conceptEvidence).values({ userId: u, conceptId });

  const documentKey = await storage.put(Buffer.from("# notes"));
  const [document] = await db
    .insert(s.sourceDocuments)
    .values({
      ownerId: u,
      courseId,
      filename: "notes.md",
      mimeType: "text/markdown",
      sizeBytes: 7,
      storageKey: documentKey,
      sha256: "0".repeat(64),
    })
    .returning();
  const [segment] = await db
    .insert(s.sourceSegments)
    .values({
      sourceDocumentId: document!.id,
      ordinal: 0,
      kind: "paragraph",
      text: "notes",
      anchor: {},
    })
    .returning();
  await db.insert(s.questionSourceLinks).values({
    questionRevisionId: revisionId,
    sourceSegmentId: segment!.id,
    relationship: "evidence",
  });
  const imageKey = await storage.put(PNG_BYTES);
  const [image] = await db
    .insert(s.questionImages)
    .values({
      ownerId: u,
      storageKey: imageKey,
      sha256: "0".repeat(64),
      mimeType: "image/png",
      sizeBytes: PNG_BYTES.length,
    })
    .returning();
  await db
    .insert(s.questionRevisionImages)
    .values({ questionRevisionId: revisionId, imageId: image!.id, altText: "dot" });

  const [session] = await db
    .insert(s.studySessions)
    .values({
      userId: u,
      courseId,
      questionSetId: setId,
      mode: "quiz",
      revealMode: "each",
      itemOrder: [questionId],
      revisionIds: { [questionId]: revisionId },
      policyVersion,
    })
    .returning();
  const [attempt] = await db
    .insert(s.attempts)
    .values({
      userId: u,
      sessionId: session!.id,
      questionId,
      questionRevisionId: revisionId,
      response: { kind: "text", text: "two" },
      gradingOutcome: "incorrect",
      isCorrect: false,
      startedAt: now,
      idempotencyKey: randomUUID(),
    })
    .returning();
  await db
    .insert(s.reviewStates)
    .values({ userId: u, questionId, policyVersion, lastAttemptId: attempt!.id });
  await db.insert(s.helpEvents).values({
    userId: u,
    sessionId: session!.id,
    questionId,
    questionRevisionId: revisionId,
    action: "small_hint",
    level: "conceptual_hint",
    contentText: "count",
  });
  await db
    .insert(s.answerExplanations)
    .values({ userId: u, attemptId: attempt!.id, disclosure: "full" });
  await db
    .insert(s.gradingOverrides)
    .values({ attemptId: attempt!.id, userId: u, outcome: "correct", reason: "same thing" });
  await db.insert(s.contentReports).values({
    userId: u,
    questionId,
    questionRevisionId: revisionId,
    reason: "other",
    previousStatus: "active",
  });
  await db.insert(s.approvedHints).values({
    questionRevisionId: revisionId,
    level: "conceptual_hint",
    text: "count",
    origin: "owner",
  });
  await db.insert(s.contentChecks).values({
    questionRevisionId: revisionId,
    runId: randomUUID(),
    checkName: "schema",
    result: "pass",
    validatorVersion: "1",
    inputHash: "h",
  });
  await db
    .insert(s.contentReviewDecisions)
    .values({ questionRevisionId: revisionId, reviewerId: u, decision: "approve" });
  await db.insert(s.questionRewrites).values({
    ownerId: u,
    questionId,
    baseRevisionId: revisionId,
    mode: "rephrase",
    content: {} as never,
    origin: "ai_variant",
    evidenceStatus: "unresolved",
  });
  const [solution] = await db
    .insert(s.workedSolutions)
    .values({
      ownerId: u,
      questionRevisionId: revisionId,
      methodLabel: "Count",
      status: "human_reviewed",
    })
    .returning();
  await db
    .insert(s.solutionSteps)
    .values({ solutionId: solution!.id, ordinal: 0, instruction: "Set x", code: "x = 1" });
  const [activity] = await db
    .insert(s.guidedActivities)
    .values({
      userId: u,
      courseId,
      questionId,
      solutionId: solution!.id,
      level: 0,
      completed: [],
    })
    .returning();
  await db.insert(s.stepAttempts).values({
    userId: u,
    activityId: activity!.id,
    answer: "x = 1",
    matched: true,
    idempotencyKey: randomUUID(),
  });
  await db.insert(s.variantTemplates).values({ ownerId: u, questionId, spec: {} as never });
  await db
    .insert(s.generatedVariants)
    .values({ questionId, parentQuestionId: questionId, params: {}, paramsKey: "k" });
  const [lesson] = await db
    .insert(s.topicLessons)
    .values({ userId: u, courseId, conceptId })
    .returning();
  await db.insert(s.lessonPredictions).values({
    lessonId: lesson!.id,
    ordinal: 0,
    questionId,
    questionRevisionId: revisionId,
    segmentIds: [segment!.id],
  });

  const [job] = await db
    .insert(s.contentJobs)
    .values({ ownerId: u, type: "import_extract", input: {} })
    .returning();
  const [draft] = await db
    .insert(s.importDrafts)
    .values({ ownerId: u, courseId, sourceDocumentId: document!.id, jobId: job!.id })
    .returning();
  await db
    .insert(s.importDraftItems)
    .values({ draftId: draft!.id, position: 0, kind: "question", payload: {} as never });

  await db
    .insert(s.feedback)
    .values({ userId: u, kind: "idea", message: "Dark mode", clientKey: randomUUID() });
  await db.insert(s.aiConsents).values({ userId: u, noticeVersion: "1" });
  await db
    .insert(s.aiCallLogs)
    .values({ userId: u, route: "help", method: "generateText", outcome: "success" });
  await db.insert(s.aiCallLeases).values({ userId: u, route: "help", expiresAt: later });
  await db.insert(s.aiUsage).values({ userId: u, windowStart: now, count: 1 });
  await db
    .insert(s.aiRateWindows)
    .values({ subject: u, period: "day", windowStart: now, count: 1 });
  await publishSet(db, u, setId);
  return { setId, documentKey, imageKey };
}

describe("account data", () => {
  it("knows every table", async () => {
    const tables = (
      await query(sql`select tablename from pg_tables where schemaname = 'public'`)
    ).map((r) => r.tablename as string);
    const known = [...OWNED_TABLES.map((t) => t.table), ...SHARED_TABLES];
    expect(tables.sort()).toEqual(known.sort());
  });

  it("exports and deletes everything one user owns, and nothing of anyone else", async () => {
    const mine = await fill(alice);
    const { share } = await publishSet(db, alice.id, mine.setId);
    await joinShare(db, storage, bob.id, share!.code, { newCourse: true });

    const before = new Map<string, string[]>();
    for (const { table, where } of OWNED_TABLES) {
      before.set(table, await rowTexts(table, where(alice.id)));
    }
    const empty = [...before].filter(([, rows]) => rows.length === 0).map(([table]) => table);
    expect(empty).toEqual([]);
    const bobSets = await rowTexts("question_sets", sql`owner_id = ${bob.id}`);

    const zip = unzipSync(await exportAccount(db, alice.id, storage));
    for (const { table } of OWNED_TABLES) {
      const rows = JSON.parse(strFromU8(zip[`data/${table}.json`]!));
      expect(rows, table).toHaveLength(before.get(table)!.length);
    }
    expect(strFromU8(zip[`files/${mine.documentKey}`]!)).toBe("# notes");
    expect(zip[`files/${mine.imageKey}`]).toBeDefined();
    const everything = Object.values(zip)
      .map((bytes) => strFromU8(bytes))
      .join("\n");
    expect(everything).not.toContain(bob.id);
    const [credential] = await query(sql`select password from account where user_id = ${alice.id}`);
    expect(everything).not.toContain(credential!.password as string);

    await deleteAccount(db, alice.id, storage);

    for (const { table } of OWNED_TABLES) {
      const left = new Set(await rowTexts(table, sql`true`));
      expect(
        before.get(table)!.filter((row) => left.has(row)),
        table,
      ).toEqual([]);
    }
    for (const table of [...OWNED_TABLES.map((t) => t.table), ...SHARED_TABLES]) {
      expect(await rowTexts(table, sql`strpos(t::text, ${alice.id}) > 0`), table).toEqual([]);
    }
    expect(await storage.exists(mine.documentKey)).toBe(false);
    expect(await storage.exists(mine.imageKey)).toBe(false);
    // Bob's copy of the shared set is Bob's.
    expect((await rowTexts("question_sets", sql`owner_id = ${bob.id}`)).length).toBe(
      bobSets.length,
    );
    // Running it again does nothing.
    await deleteAccount(db, alice.id, storage);
  });

  it("exports the rest when one stored file cannot be read", async () => {
    const erin = await signUpUser(db);
    const course = await createCourse(db, erin.id, {
      title: "CS",
      subject: "CS",
      language: "python",
    });
    await db.insert(s.sourceDocuments).values({
      ownerId: erin.id,
      courseId: course.id,
      filename: "gone.md",
      mimeType: "text/markdown",
      sizeBytes: 1,
      storageKey: "not-a-key",
      sha256: "0".repeat(64),
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const zip = unzipSync(await exportAccount(db, erin.id, storage));
    expect(strFromU8(zip["README.txt"]!)).toContain("could not be read: not-a-key");
    expect(zip["data/courses.json"]).toBeDefined();
    await deleteAccount(db, erin.id, storage);
    expect(await db.select().from(s.pendingFileDeletions)).toHaveLength(0);
  });

  it("finishes removing files after an interruption", async () => {
    const key = await storage.put(Buffer.from("x"));
    await db.insert(s.pendingFileDeletions).values({ storageKey: key });
    const broken = { ...storage, delete: vi.fn().mockRejectedValue(new Error("disk")) };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await drainFileDeletions(db, broken as unknown as StorageAdapter);
    expect(await db.select().from(s.pendingFileDeletions)).toHaveLength(1);
    await drainFileDeletions(db, storage);
    expect(await db.select().from(s.pendingFileDeletions)).toHaveLength(0);
    expect(await storage.exists(key)).toBe(false);
  });
});

describe("account routes", () => {
  const remove = (user: TestUser | null, password: string) =>
    call(meDelete, "/api/me", user, { method: "DELETE", body: { password } });

  it("needs a signed-in user", async () => {
    expect((await remove(null, "correct horse")).status).toBe(401);
    const res = await exportPost(new Request("http://localhost/api/me/export", { method: "POST" }));
    expect(res.status).toBe(401);
  });

  it("downloads a ZIP", async () => {
    const res = await exportPost(
      new Request("http://localhost/api/me/export", {
        method: "POST",
        headers: { cookie: bob.cookie, origin: "http://localhost:3000" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    const zip = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(zip["data/user.json"]).toBeDefined();
  });

  it("deletes only after the password is given again", async () => {
    const carol = await signUpUser(db);
    const wrong = await remove(carol, "nope");
    expect(wrong.status).toBe(403);
    expect((await call(meGet, "/api/me", carol)).status).toBe(200);
    expect((await remove(carol, "correct horse")).status).toBe(204);
    expect((await call(meGet, "/api/me", carol)).status).toBe(401);
  });

  it("limits password guesses", async () => {
    const dave = await signUpUser(db);
    for (let i = 0; i < 5; i++) expect((await remove(dave, "nope")).status).toBe(403);
    expect((await remove(dave, "correct horse")).status).toBe(429);
    await deleteUsers(db, [dave.id]);
  });
});
