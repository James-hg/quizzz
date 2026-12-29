import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-archive-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import {
  DELETE as courseRestore,
  POST as courseArchive,
} from "@/app/api/courses/[courseId]/archive/route";
import { DELETE as fileDelete } from "@/app/api/imports/[importId]/file/route";
import { PATCH as itemPatch } from "@/app/api/imports/[importId]/items/[itemId]/route";
import { POST as publishPost } from "@/app/api/imports/[importId]/publish/route";
import { DELETE as importDelete, GET as importGet } from "@/app/api/imports/[importId]/route";
import {
  DELETE as setRestore,
  POST as setArchive,
} from "@/app/api/question-sets/[setId]/archive/route";
import { strFromU8, unzipSync } from "fflate";
import { deleteAccount, exportAccount } from "@/server/account/service";
import { createConcept, listTagging, setQuestionConcepts } from "@/server/concepts/service";
import { countReviewQueue, getReviewQueue } from "@/server/content-checks/review";
import { listArchived } from "@/server/content/archive";
import { createCourse, deleteCourse, listCourses } from "@/server/content/courses";
import {
  listCourseImports,
  listLiveSessions,
  listQuestionSetsWithCounts,
  listRecentQuestionSets,
} from "@/server/content/overview";
import { createQuestionSet, deleteQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import * as s from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { limitsFromEnv } from "@/server/extract/limits";
import { createImage } from "@/server/images/service";
import { createImport } from "@/server/import/drafts";
import { createJob } from "@/server/jobs/runner";
import { startLesson } from "@/server/lessons/service";
import { recommendToday } from "@/server/planner/today";
import { courseProgress } from "@/server/progress/service";
import { submitAnswer } from "@/server/sessions/answers";
import { startOrResumeCourseSession } from "@/server/sessions/course-session";
import { startOrResumeSession } from "@/server/sessions/service";
import { joinShare, previewShare, publishSet } from "@/server/sharing/service";
import { createSolution, updateSolution } from "@/server/solutions/service";
import { getStorage } from "@/server/storage";
import { call } from "@/test/api";
import { PNG_BYTES } from "@/test/images";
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
  await rm(storageDir, { recursive: true, force: true });
});

const DAY = 86_400_000;
const inParams = <T extends Record<string, string>>(params: T) => ({ body: {}, params });

async function addQuestion(userId: string, setId: string, prompt: string) {
  return createQuestion(
    db,
    userId,
    setId,
    {
      type: "mcq_single",
      prompt,
      options: [
        { id: "a", text: "A" },
        { id: "b", text: "B" },
      ],
      correctOptionIds: ["b"],
    },
    true,
  );
}

/** A course with two sets of two questions, every question due for review. */
async function makeCourse(user: TestUser = alice) {
  const course = await createCourse(db, user.id, { title: `C ${randomUUID()}`, subject: "S" });
  const kept = await createQuestionSet(db, user.id, course.id, "Kept");
  const put = await createQuestionSet(db, user.id, course.id, "Put away");
  const ids: Record<"kept" | "put", string[]> = { kept: [], put: [] };
  for (const [name, set] of [
    ["kept", kept],
    ["put", put],
  ] as const) {
    for (const n of [1, 2]) {
      const q = await addQuestion(user.id, set.id, `${name} ${n}`);
      ids[name].push(q.id);
      await db.insert(s.reviewStates).values({
        userId: user.id,
        questionId: q.id,
        state: "reviewing",
        stepIndex: 1,
        nextDueAt: new Date(Date.now() - 2 * DAY),
        lastIndependentSuccessAt: new Date(Date.now() - 10 * DAY),
        distinctSuccessDays: 1,
      });
    }
  }
  return { course, kept, put, ids };
}

const scheduleOf = (questionIds: string[]) =>
  Promise.all(
    questionIds.map(async (id) => {
      const [row] = await db.select().from(s.reviewStates).where(eq(s.reviewStates.questionId, id));
      return row;
    }),
  );

const archiveSet = (id: string, as = alice) =>
  call(setArchive, "/api/x", as, inParams({ setId: id }));
const restoreSet = (id: string, as = alice) =>
  call(setRestore, "/api/x", as, { method: "DELETE", params: { setId: id } });
const archiveCourse = (id: string, as = alice) =>
  call(courseArchive, "/api/x", as, inParams({ courseId: id }));
const restoreCourse = (id: string, as = alice) =>
  call(courseRestore, "/api/x", as, { method: "DELETE", params: { courseId: id } });

/** Every question a new session of this mode would ask, without keeping the session. */
async function asked(courseId: string, mode: "review" | "exam" | "mixed") {
  const started = await startOrResumeCourseSession(db, alice.id, {
    courseId,
    mode,
    timeBudgetMinutes: 20,
  });
  if ("limitation" in started) return [];
  const [row] = await db
    .select()
    .from(s.studySessions)
    .where(eq(s.studySessions.id, started.session.id));
  await db.delete(s.studySessions).where(eq(s.studySessions.id, started.session.id));
  return [...row!.itemOrder].sort();
}

describe("archiving a question set", () => {
  it("leaves lists, Today and new sessions, and comes back with its schedule intact", async () => {
    const { course, kept, put, ids } = await makeCourse();
    const all = [...ids.kept, ...ids.put].sort();
    expect(await asked(course.id, "review")).toEqual(all);
    const before = await scheduleOf(ids.put);

    expect((await archiveSet(put.id)).status).toBe(204);
    // Twice is fine and keeps the first date.
    const [first] = await db.select().from(s.questionSets).where(eq(s.questionSets.id, put.id));
    expect((await archiveSet(put.id)).status).toBe(204);
    const [again] = await db.select().from(s.questionSets).where(eq(s.questionSets.id, put.id));
    expect(again!.archivedAt).toEqual(first!.archivedAt);

    const listed = await listQuestionSetsWithCounts(db, alice.id, course.id);
    expect(listed.map((x) => x.id)).toEqual([kept.id]);
    const recent = await listRecentQuestionSets(db, alice.id, 100);
    expect(recent.map((x) => x.id)).not.toContain(put.id);
    expect((await listTagging(db, alice.id, course.id)).map((q) => q.id).sort()).toEqual(
      [...ids.kept].sort(),
    );
    const today = await recommendToday(db, alice.id, course.id);
    expect(today).toMatchObject({ availableCount: 2, dueCount: 2 });
    for (const mode of ["review", "exam"] as const) {
      expect(await asked(course.id, mode)).toEqual([...ids.kept].sort());
    }
    await expect(startOrResumeSession(db, alice.id, put.id)).rejects.toMatchObject({
      code: "archived",
    });
    const archived = await listArchived(db, alice.id);
    expect(archived.sets.map((x) => x.id)).toContain(put.id);
    // Its progress stays in the course's history, marked.
    const progress = await courseProgress(db, alice.id, course.id);
    expect(progress.sets.find((x) => x.id === put.id)).toMatchObject({ archived: true });

    expect((await restoreSet(put.id)).status).toBe(204);
    expect(await asked(course.id, "review")).toEqual(all);
    expect(await scheduleOf(ids.put)).toEqual(before);
  });

  it("lets a running session be finished, and resumes it", async () => {
    const { put, ids } = await makeCourse();
    const started = await startOrResumeSession(db, alice.id, put.id);
    await archiveSet(put.id);

    const resumed = await startOrResumeSession(db, alice.id, put.id);
    expect(resumed).toMatchObject({ created: false, session: { id: started.session.id } });
    // Off the home page, found with the archived set.
    expect((await listLiveSessions(db, alice.id)).map((x) => x.sessionId)).not.toContain(
      started.session.id,
    );
    const archived = await listArchived(db, alice.id);
    expect(archived.sets.find((x) => x.id === put.id)!.running).toMatchObject([
      {
        sessionId: started.session.id,
        path: `/question-sets/${put.id}/play/${started.session.id}`,
      },
    ]);
    const answered = await submitAnswer(db, alice.id, started.session.id, {
      questionId: ids.put[0]!,
      response: { kind: "options", selectedOptionIds: ["b"] },
      idempotencyKey: randomUUID(),
      pass: 1,
    });
    expect(answered).toBeTruthy();
  });

  it("stops its share link from taking new students until restored", async () => {
    const { put } = await makeCourse();
    const share = (await publishSet(db, alice.id, put.id)).share!;
    const joined = await joinShare(db, getStorage(), bob.id, share.code, { newCourse: true });
    const carol = await signUpUser(db);
    try {
      await archiveSet(put.id);

      await expect(previewShare(db, carol.id, share.code)).rejects.toMatchObject({ status: 404 });
      await expect(
        joinShare(db, getStorage(), carol.id, share.code, { newCourse: true }),
      ).rejects.toMatchObject({ status: 404 });
      await expect(publishSet(db, alice.id, put.id)).rejects.toMatchObject({ code: "archived" });
      // Who already joined keeps their copy, and is still led to it.
      expect((await previewShare(db, bob.id, share.code)).copy).toMatchObject({
        questionSetId: joined.questionSetId,
      });
      expect(await startOrResumeSession(db, bob.id, joined.questionSetId)).toMatchObject({
        created: true,
      });

      await restoreSet(put.id);
      expect((await previewShare(db, carol.id, share.code)).questionCount).toBe(2);
    } finally {
      await deleteUsers(db, [carol.id]);
    }
  });

  it("is left out of the review queue while archived", async () => {
    const { course, put, ids } = await makeCourse();
    const [question] = await db.select().from(s.questions).where(eq(s.questions.id, ids.put[0]!));
    await db.insert(s.contentReports).values({
      userId: alice.id,
      questionId: question!.id,
      questionRevisionId: question!.currentRevisionId!,
      reason: "other",
      previousStatus: "active",
    });
    expect(await countReviewQueue(db, alice.id, course.id)).toBe(1);

    await archiveSet(put.id);
    expect(await countReviewQueue(db, alice.id, course.id)).toBe(0);
    expect((await getReviewQueue(db, alice.id, course.id)).reports).toEqual([]);

    await restoreSet(put.id);
    expect(await countReviewQueue(db, alice.id, course.id)).toBe(1);
  });
});

describe("archiving a course", () => {
  it("leaves home and starts nothing new, while a running session can be finished", async () => {
    const { course, kept, ids } = await makeCourse();
    const running = await startOrResumeCourseSession(db, alice.id, {
      courseId: course.id,
      mode: "review",
      timeBudgetMinutes: 5,
    });
    const share = (await publishSet(db, alice.id, kept.id)).share!;
    const concept = await createConcept(db, alice.id, course.id, {
      name: "Lists",
      description: "",
      methodTags: [],
    });
    await setQuestionConcepts(db, alice.id, ids.kept[0]!, [
      { conceptId: concept.id, role: "primary" },
    ]);

    expect((await archiveCourse(course.id)).status).toBe(204);

    expect((await listCourses(db, alice.id)).map((c) => c.id)).not.toContain(course.id);
    const recent = await listRecentQuestionSets(db, alice.id, 100);
    expect(recent.map((x) => x.courseId)).not.toContain(course.id);
    expect(await recommendToday(db, alice.id, course.id)).toMatchObject({
      availableCount: 0,
      dueCount: 0,
      liveSessionId: running.session.id,
    });
    for (const mode of ["exam", "mixed"] as const) {
      await expect(
        startOrResumeCourseSession(db, alice.id, {
          courseId: course.id,
          mode,
          timeBudgetMinutes: 5,
        }),
      ).rejects.toMatchObject({ code: "archived" });
    }
    await expect(
      startOrResumeCourseSession(db, alice.id, {
        courseId: course.id,
        mode: "learn",
        topicId: concept.id,
        timeBudgetMinutes: 5,
      }),
    ).rejects.toMatchObject({ code: "archived" });
    await expect(startLesson(db, alice.id, concept.id)).rejects.toMatchObject({
      code: "archived",
    });
    await expect(startOrResumeSession(db, alice.id, kept.id)).rejects.toMatchObject({
      code: "archived",
    });
    await expect(previewShare(db, bob.id, share.code)).rejects.toMatchObject({ status: 404 });

    // The review started before is resumed and answered as usual.
    const resumed = await startOrResumeCourseSession(db, alice.id, {
      courseId: course.id,
      mode: "review",
      timeBudgetMinutes: 5,
    });
    expect(resumed).toMatchObject({ created: false, session: { id: running.session.id } });
    const [row] = await db
      .select()
      .from(s.studySessions)
      .where(eq(s.studySessions.id, running.session.id));
    await submitAnswer(db, alice.id, running.session.id, {
      questionId: row!.itemOrder[0]!,
      response: { kind: "options", selectedOptionIds: ["b"] },
      idempotencyKey: randomUUID(),
      pass: 1,
    });
    const archived = await listArchived(db, alice.id);
    expect(archived.courses.find((c) => c.id === course.id)!.running).toMatchObject([
      { sessionId: running.session.id, path: `/sessions/${running.session.id}` },
    ]);

    expect((await restoreCourse(course.id)).status).toBe(204);
    expect((await listCourses(db, alice.id)).map((c) => c.id)).toContain(course.id);
    expect(await recommendToday(db, alice.id, course.id)).toMatchObject({ availableCount: 4 });
  });

  it("still lists a set that was archived on its own", async () => {
    const { course, put } = await makeCourse();
    await archiveSet(put.id);
    await archiveCourse(course.id);
    const found = (await listArchived(db, alice.id)).sets.find((x) => x.id === put.id);
    expect(found?.courseArchivedAt).toBeTruthy();
  });

  it("takes no copy of another share", async () => {
    const theirs = await makeCourse(bob);
    const share = (await publishSet(db, bob.id, theirs.kept.id)).share!;
    const { course } = await makeCourse();
    await archiveCourse(course.id);
    await expect(
      joinShare(db, getStorage(), alice.id, share.code, { courseId: course.id }),
    ).rejects.toMatchObject({ code: "archived" });
  });

  it("is what deleting a studied course or set now suggests", async () => {
    const { course, put, ids } = await makeCourse();
    const session = await startOrResumeSession(db, alice.id, put.id);
    await submitAnswer(db, alice.id, session.session.id, {
      questionId: ids.put[0]!,
      response: { kind: "options", selectedOptionIds: ["a"] },
      idempotencyKey: randomUUID(),
      pass: 1,
    });
    await expect(deleteCourse(db, alice.id, course.id)).rejects.toMatchObject({
      code: "has_history",
      message: expect.stringContaining("Archive the course instead"),
    });
    await expect(deleteQuestionSet(db, alice.id, put.id)).rejects.toMatchObject({
      message: expect.stringContaining("Archive the set instead"),
    });
  });
});

const QUIZ = "# Week 1\n\n1. What is len([1, 2])?\n\n- 1\n- **2**\n- 3\n";

async function upload(user: TestUser = alice) {
  const course = await createCourse(db, user.id, { title: `I ${randomUUID()}`, subject: "S" });
  const draft = await createImport(
    db,
    getStorage(),
    user.id,
    course.id,
    { filename: "quiz.md", mimeType: "text/markdown", bytes: Buffer.from(QUIZ), kind: "both" },
    limitsFromEnv(getEnv()),
  );
  const [document] = await db
    .select()
    .from(s.sourceDocuments)
    .where(eq(s.sourceDocuments.id, draft.source!.id));
  return { course, draft, document: document! };
}

async function publish(draftId: string, itemId: string) {
  await call(itemPatch, "/api/x", alice, {
    method: "PATCH",
    body: { decision: "accepted" },
    params: { importId: draftId, itemId },
  });
  const published = await call(publishPost, "/api/x", alice, {
    body: { title: "From the file" },
    params: { importId: draftId },
  });
  expect(published.status).toBe(201);
  return published.body.questionSetId as string;
}

const remove = (importId: string, as = alice) =>
  call(importDelete, "/api/x", as, { method: "DELETE", params: { importId } });
const removeFile = (importId: string, as = alice) =>
  call(fileDelete, "/api/x", as, { method: "DELETE", params: { importId } });
const stored = (key: string) =>
  getStorage()
    .get(key)
    .then(
      () => true,
      () => false,
    );
const rows = async (documentId: string) => ({
  documents: (await db.select().from(s.sourceDocuments).where(eq(s.sourceDocuments.id, documentId)))
    .length,
  segments: (
    await db
      .select()
      .from(s.sourceSegments)
      .where(eq(s.sourceSegments.sourceDocumentId, documentId))
  ).length,
  drafts: (
    await db.select().from(s.importDrafts).where(eq(s.importDrafts.sourceDocumentId, documentId))
  ).length,
});

describe("removing uploads", () => {
  it("deletes an import that was never published, with its file", async () => {
    const { course, draft, document } = await upload();
    expect(await stored(document.storageKey)).toBe(true);
    // A published import's operation does not apply.
    expect((await removeFile(draft.id)).body.error.code).toBe("not_published");

    expect((await remove(draft.id)).status).toBe(204);

    expect(await rows(document.id)).toEqual({ documents: 0, segments: 0, drafts: 0 });
    expect(await stored(document.storageKey)).toBe(false);
    expect(await listCourseImports(db, alice.id, course.id)).toEqual([]);
    expect(await db.select().from(s.pendingFileDeletions)).toEqual([]);
    expect((await remove(draft.id)).status).toBe(404);
  });

  it("deletes the pictures of the import, and stops a file still being read", async () => {
    const { draft, document } = await upload();
    const image = await createImage(db, getStorage(), alice.id, PNG_BYTES, 1_000_000);
    const [row] = await db.select().from(s.questionImages).where(eq(s.questionImages.id, image.id));
    const item = draft.items[0]!;
    await db
      .update(s.importDraftItems)
      .set({ payload: { ...item.payload, image: { imageId: image.id, alt: "dot" } } as never })
      .where(eq(s.importDraftItems.id, item.id));
    const job = await createJob(db, {
      ownerId: alice.id,
      type: "import_extract",
      input: { draftId: draft.id },
    });
    await db
      .update(s.importDrafts)
      .set({ status: "processing", jobId: job.id })
      .where(eq(s.importDrafts.id, draft.id));

    expect((await remove(draft.id)).status).toBe(204);

    const [stopped] = await db.select().from(s.contentJobs).where(eq(s.contentJobs.id, job.id));
    expect(stopped!.status).toBe("cancelled");
    expect(await rows(document.id)).toEqual({ documents: 0, segments: 0, drafts: 0 });
    expect(
      await db.select().from(s.questionImages).where(eq(s.questionImages.id, image.id)),
    ).toEqual([]);
    expect(await stored(row!.storageKey)).toBe(false);
  });

  it("removes only the file of a published import, keeping questions and answers", async () => {
    const { course, draft, document } = await upload();
    const setId = await publish(draft.id, draft.items[0]!.id);
    const [question] = await db
      .select()
      .from(s.questions)
      .where(eq(s.questions.questionSetId, setId));
    const [segment] = await db
      .select()
      .from(s.sourceSegments)
      .where(eq(s.sourceSegments.sourceDocumentId, document.id));
    const solution = await createSolution(db, alice.id, question!.id, {
      methodLabel: "count",
      steps: [
        {
          instruction: "Look",
          code: "a",
          explanation: "",
          alternatives: [],
          sourceSegmentIds: [segment!.id],
        },
        {
          instruction: "Count",
          code: "b",
          explanation: "",
          alternatives: [],
          sourceSegmentIds: [],
        },
      ],
    });
    const session = await startOrResumeSession(db, alice.id, setId);
    await submitAnswer(db, alice.id, session.session.id, {
      questionId: question!.id,
      response: { kind: "options", selectedOptionIds: ["a"] },
      idempotencyKey: randomUUID(),
      pass: 1,
    });
    const linksBefore = await db
      .select()
      .from(s.questionSourceLinks)
      .where(eq(s.questionSourceLinks.questionRevisionId, question!.currentRevisionId!));
    expect(linksBefore).not.toEqual([]);
    expect((await remove(draft.id)).body.error.code).toBe("published");

    const removed = await removeFile(draft.id);
    expect(removed.status).toBe(200);
    expect(removed.body.import.source.fileRemovedAt).toBeTruthy();
    expect(removed.body.import.items[0].sources).toEqual([]);

    expect(await rows(document.id)).toEqual({ documents: 1, segments: 0, drafts: 1 });
    expect(await stored(document.storageKey)).toBe(false);
    expect(
      await db
        .select()
        .from(s.questionSourceLinks)
        .where(eq(s.questionSourceLinks.questionRevisionId, question!.currentRevisionId!)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(s.attempts)
        .where(and(eq(s.attempts.userId, alice.id), eq(s.attempts.questionId, question!.id))),
    ).toHaveLength(1);
    const [after] = await db.select().from(s.questions).where(eq(s.questions.id, question!.id));
    expect(after).toEqual(question);
    expect((await listCourseImports(db, alice.id, course.id))[0]!.fileRemovedAt).toBeTruthy();
    // The solution forgot the passage, so it can still be saved.
    const steps = await db
      .select()
      .from(s.solutionSteps)
      .where(eq(s.solutionSteps.solutionId, solution.id));
    expect(steps.flatMap((x) => x.sourceSegmentIds)).toEqual([]);
    await updateSolution(db, alice.id, solution.id, {
      methodLabel: "count",
      steps: steps.map((x) => ({
        instruction: x.instruction,
        code: x.code,
        explanation: x.explanation,
        alternatives: x.alternatives,
        sourceSegmentIds: x.sourceSegmentIds,
      })),
    });
    // Again changes nothing.
    const again = await removeFile(draft.id);
    expect(again.body.import.source.fileRemovedAt).toBe(removed.body.import.source.fileRemovedAt);
  });
});

describe("another user", () => {
  it("gets 404 for everything, and nothing changes", async () => {
    const { course, put } = await makeCourse();
    const { draft, document } = await upload();

    for (const response of [
      await archiveCourse(course.id, bob),
      await restoreCourse(course.id, bob),
      await archiveSet(put.id, bob),
      await restoreSet(put.id, bob),
      await remove(draft.id, bob),
      await removeFile(draft.id, bob),
      await call(importGet, "/api/x", bob, { params: { importId: draft.id } }),
    ]) {
      expect(response.status).toBe(404);
    }
    expect((await listCourses(db, alice.id)).map((c) => c.id)).toContain(course.id);
    expect((await listArchived(db, bob.id)).courses.map((c) => c.id)).not.toContain(course.id);
    expect(await stored(document.storageKey)).toBe(true);
    expect(await rows(document.id)).toMatchObject({ documents: 1, drafts: 1 });
  });
});

describe("account export and deletion", () => {
  it("include the new dates, and do not look for a removed file", async () => {
    const carol = await signUpUser(db);
    const { course, put } = await makeCourse(carol);
    await archiveCourse(course.id, carol);
    await archiveSet(put.id, carol);
    const kept = await upload(carol);
    await db
      .update(s.importDrafts)
      .set({ status: "published" })
      .where(eq(s.importDrafts.id, kept.draft.id));
    await removeFile(kept.draft.id, carol);

    const zip = unzipSync(await exportAccount(db, carol.id));
    const data = (table: string) =>
      JSON.parse(strFromU8(zip[`data/${table}.json`]!)) as Record<string, unknown>[];
    expect(data("courses").filter((c) => c.archived_at)).toHaveLength(1);
    expect(data("question_sets").filter((c) => c.archived_at)).toHaveLength(1);
    expect(data("source_documents")[0]!.file_removed_at).toBeTruthy();
    expect(strFromU8(zip["README.txt"]!)).not.toContain("could not be read");

    await deleteAccount(db, carol.id);
    expect(await db.select().from(s.user).where(eq(s.user.id, carol.id))).toEqual([]);
  });
});
