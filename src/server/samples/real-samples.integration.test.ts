// The shipped sample courses, loaded for real: what a new student gets.
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-real-samples-"));
process.env.STORAGE_DIR = storageDir;
process.env.SAMPLES_DIR = "fixtures/sample-courses";
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as approvePost } from "@/app/api/courses/[courseId]/review-queue/approve-selected/route";
import { POST as loadPost } from "@/app/api/samples/[language]/load/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { listQuestionSetsWithCounts } from "@/server/content/overview";
import { getDb } from "@/server/db";
import { questionRevisions, questions } from "@/server/db/schema";
import { authRequest } from "@/test/auth-helpers";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { readSamples, resolveSamplesDir } from "./directory";

const { samples } = await readSamples(resolveSamplesDir(process.env.SAMPLES_DIR));

const db = getDb();
let student: TestUser;

beforeAll(async () => {
  student = await signUpUser(db);
});

afterAll(async () => {
  await deleteUsers(db, [student.id]);
  await rm(storageDir, { recursive: true, force: true });
});

async function call(handler: unknown, body: unknown, params: Record<string, string> = {}) {
  const request = authRequest("/x", { method: "POST", body, cookie: student.cookie });
  const response = await (
    handler as (r: Request, c: { params: Promise<never> }) => Promise<Response>
  )(request, { params: Promise.resolve(params as never) });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

describe("bundled sample courses, loaded", () => {
  it("are all five", () => {
    expect(samples.map((s) => s.language)).toEqual(["c", "cpp", "java", "javascript", "python"]);
  });

  for (const sample of samples) {
    it(`${sample.language}: drafts wait for review, and all of them can be approved`, async () => {
      const unchecked = sample.course.questions.filter((q) => !q.provenance).length;
      const total = sample.course.questions.length;
      const loaded = await call(loadPost, undefined, { language: sample.language });
      expect(loaded.status).toBe(201);
      expect(loaded.body).toMatchObject({ questionCount: total, needsReviewCount: unchecked });
      const { courseId, questionSetId } = loaded.body as {
        courseId: string;
        questionSetId: string;
      };

      const counts = async () => (await listQuestionSetsWithCounts(db, student.id, courseId))[0];
      expect(await counts()).toMatchObject({
        playableCount: total - unchecked,
        needsReviewCount: unchecked,
      });
      // With nothing checked there is nothing to practise at all.
      if (unchecked === total) {
        const early = await call(sessionsPost, { questionSetId, mode: "quiz" });
        expect(early.status).toBe(409);
        expect(early.body.error.code).toBe("no_playable_questions");
      }
      if (unchecked === 0) return;

      const drafts = await db
        .select({ id: questionRevisions.id, status: questionRevisions.evidenceStatus })
        .from(questionRevisions)
        .innerJoin(questions, eq(questions.id, questionRevisions.questionId))
        .where(eq(questions.questionSetId, questionSetId));
      const revisionIds = drafts.filter((d) => d.status === "needs_review").map((d) => d.id);
      // The content checks run on approval, so this also shows that every draft passes them.
      for (let start = 0; start < revisionIds.length; start += 50) {
        const approved = await call(
          approvePost,
          { confirmed: true, revisionIds: revisionIds.slice(start, start + 50) },
          { courseId },
        );
        expect(approved.status, JSON.stringify(approved.body)).toBe(200);
      }
      expect(await counts()).toMatchObject({ playableCount: total, needsReviewCount: 0 });
    }, 60_000);
  }
});
