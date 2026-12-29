import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PATCH as questionPatch } from "@/app/api/questions/[questionId]/route";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { getQuestion, listPlayableItems } from "@/server/content/questions";
import { acceptRewrite, saveRewrite } from "@/server/content/rewrites";
import { getDb } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import { contentReviewDecisions, questionSets, questions } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

/**
 * WP1 (#102): the editor's approve tick is the same decision as the review queue's approve, so
 * AI-proposed, AI-variant and sample content must pass the required checks there too.
 */

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "CS", subject: "S" })).id;
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const OPTIONS = [
  { id: "a", text: "A" },
  { id: "b", text: "B" },
  { id: "c", text: "C" },
];

async function makeSet(origin: "manual" | "imported" = "manual") {
  const set = await createQuestionSet(db, alice.id, courseId, `Set ${randomUUID()}`);
  if (origin === "imported") {
    await db.update(questionSets).set({ origin: "imported" }).where(eq(questionSets.id, set.id));
  }
  return set;
}

/** A stored question with one revision, as AI proposals and samples are saved. */
async function storedQuestion(
  setId: string,
  revision: {
    origin: "original" | "ai_proposed" | "ai_variant" | "sample";
    evidenceStatus: "human_reviewed" | "generated_unreviewed" | "needs_review" | "rejected";
    explanation?: string | null;
    correct?: string[];
    status?: "active" | "excluded";
  },
) {
  const [q] = await db
    .insert(questions)
    .values({ questionSetId: setId, position: 0, status: revision.status ?? "excluded" })
    .returning();
  const rev = await addRevision(db, q!.id, {
    type: "mcq_single",
    prompt: `Which is right? ${randomUUID()}`,
    codeSnippet: null,
    explanation: revision.explanation ?? null,
    options: OPTIONS,
    answerKey: { kind: "options", correctOptionIds: revision.correct ?? ["b"] },
    exercise: null,
    answerNotes: null,
    origin: revision.origin,
    evidenceStatus: revision.evidenceStatus,
    createdBy: alice.id,
  });
  return { q: q!, rev };
}

const patch = (questionId: string, body: object, as: TestUser = alice) =>
  call(questionPatch, "/api/x", as, { method: "PATCH", body, params: { questionId } });

const playable = async (setId: string) =>
  (await listPlayableItems(db, setId)).map((i) => i.questionId);

const decisionsFor = (revisionId: string) =>
  db
    .select()
    .from(contentReviewDecisions)
    .where(eq(contentReviewDecisions.questionRevisionId, revisionId));

describe("approving from the editor", () => {
  it("refuses AI-proposed content whose explanation names a different answer", async () => {
    const set = await makeSet();
    const { q } = await storedQuestion(set.id, {
      origin: "ai_proposed",
      evidenceStatus: "generated_unreviewed",
      explanation: "The answer is A.",
    });

    const res = await patch(q.id, { approve: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("checks_failed");
    expect(res.body.error.details.failed).toContain("explanation_answer_agreement");

    // Nothing changed: still unreviewed and out of practice.
    expect((await getQuestion(db, alice.id, q.id)).evidenceStatus).toBe("generated_unreviewed");
    expect(await playable(set.id)).toEqual([]);
  });

  it("approves content that passes, records the decision, and brings a proposal into practice", async () => {
    const set = await makeSet();
    const { q } = await storedQuestion(set.id, {
      origin: "ai_proposed",
      evidenceStatus: "generated_unreviewed",
      explanation: "The answer is B.",
    });

    const res = await patch(q.id, { approve: true });
    expect(res.status).toBe(200);
    expect(res.body.question.evidenceStatus).toBe("human_reviewed");
    expect(await decisionsFor(res.body.question.revisionId)).toEqual([
      expect.objectContaining({ decision: "approve", reviewerId: alice.id }),
    ]);
    expect(await playable(set.id)).toEqual([q.id]);
  });

  it("saves an edit and approves it in one go when the edit fixes the problem", async () => {
    const set = await makeSet();
    const { q } = await storedQuestion(set.id, {
      origin: "sample",
      evidenceStatus: "needs_review",
      explanation: "The answer is A.",
      status: "active",
    });

    const res = await patch(q.id, { explanation: "The answer is B.", approve: true });
    expect(res.status).toBe(200);
    expect(res.body.question).toMatchObject({
      explanation: "The answer is B.",
      evidenceStatus: "human_reviewed",
      origin: "sample",
    });
    expect(await decisionsFor(res.body.question.revisionId)).toHaveLength(1);
  });

  it("rolls the whole save back when an edit to approved AI content fails the checks", async () => {
    const set = await makeSet();
    const { q, rev } = await storedQuestion(set.id, {
      origin: "ai_proposed",
      evidenceStatus: "human_reviewed",
      explanation: "The answer is B.",
      status: "active",
    });

    const res = await patch(q.id, { explanation: "The answer is C.", approve: true });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("checks_failed");
    // The edit is not kept either: the approved revision is still the current one.
    const after = await getQuestion(db, alice.id, q.id);
    expect(after.revisionId).toBe(rev.id);
    expect(after.evidenceStatus).toBe("human_reviewed");
  });

  it("lets the owner edit and re-approve rejected content, behind the same checks", async () => {
    const set = await makeSet();
    const { q } = await storedQuestion(set.id, {
      origin: "ai_proposed",
      evidenceStatus: "rejected",
      explanation: "The answer is A.",
    });

    const refused = await patch(q.id, { approve: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("checks_failed");

    const ok = await patch(q.id, { explanation: "The answer is B.", approve: true });
    expect(ok.status).toBe(200);
    expect(ok.body.question.evidenceStatus).toBe("human_reviewed");
  });

  it("needs a reason when the answer differs from the imported one, and records it", async () => {
    const set = await makeSet("imported");
    const { q } = await storedQuestion(set.id, {
      origin: "original",
      evidenceStatus: "human_reviewed",
      correct: ["a"],
      status: "active",
    });
    await addRevision(db, q.id, {
      type: "mcq_single",
      prompt: "Imported, then varied",
      codeSnippet: null,
      explanation: null,
      options: OPTIONS,
      answerKey: { kind: "options", correctOptionIds: ["b"] },
      exercise: null,
      answerNotes: null,
      origin: "ai_variant",
      evidenceStatus: "needs_review",
      createdBy: alice.id,
    });

    const refused = await patch(q.id, { approve: true });
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe("key_conflict_reason_required");

    const ok = await patch(q.id, { approve: true, keyConflictReason: "The lab notes say B." });
    expect(ok.status).toBe(200);
    const [decision] = await decisionsFor(ok.body.question.revisionId);
    expect(decision!.conflictReason).toBe("The lab notes say B.");
  });

  it("leaves the owner's own questions as ordinary edits", async () => {
    const set = await makeSet();
    const { q } = await storedQuestion(set.id, {
      origin: "original",
      evidenceStatus: "human_reviewed",
      explanation: "The answer is A.",
      status: "active",
    });

    // The owner is the reviewer of their own question: no checks gate the save.
    const res = await patch(q.id, { prompt: "Reworded", approve: true });
    expect(res.status).toBe(200);
    expect(res.body.question).toMatchObject({
      prompt: "Reworded",
      evidenceStatus: "human_reviewed",
    });
    expect(await decisionsFor(res.body.question.revisionId)).toEqual([]);
  });

  it("is private: another user gets a 404 and nothing changes", async () => {
    const set = await makeSet();
    const { q, rev } = await storedQuestion(set.id, {
      origin: "ai_proposed",
      evidenceStatus: "generated_unreviewed",
    });
    const res = await patch(q.id, { approve: true }, bob);
    expect(res.status).toBe(404);
    expect((await getQuestion(db, alice.id, q.id)).revisionId).toBe(rev.id);
  });
});

describe("accepting a rewrite as a new question", () => {
  it("runs the required checks and creates nothing when they fail", async () => {
    const set = await makeSet();
    const { q, rev } = await storedQuestion(set.id, {
      origin: "original",
      evidenceStatus: "human_reviewed",
      status: "active",
    });
    const before = await db.select().from(questions).where(eq(questions.questionSetId, set.id));
    const rewrite = await saveRewrite(db, alice.id, q.id, {
      mode: "add_explanation",
      baseRevisionId: rev.id,
      content: {
        type: "mcq_single",
        prompt: (await getQuestion(db, alice.id, q.id)).prompt,
        options: OPTIONS,
        correctOptionIds: ["b"],
        explanation: "The answer is C.",
      } as never,
    });

    await expect(
      acceptRewrite(db, alice.id, rewrite.id, { confirmed: true, as: "new_question" }),
    ).rejects.toMatchObject({ code: "checks_failed" });
    const after = await db.select().from(questions).where(eq(questions.questionSetId, set.id));
    expect(after).toHaveLength(before.length);
  });

  it("records the owner's decision when the new question passes", async () => {
    const set = await makeSet();
    const { q, rev } = await storedQuestion(set.id, {
      origin: "original",
      evidenceStatus: "human_reviewed",
      status: "active",
    });
    const rewrite = await saveRewrite(db, alice.id, q.id, {
      mode: "add_explanation",
      baseRevisionId: rev.id,
      content: {
        type: "mcq_single",
        prompt: (await getQuestion(db, alice.id, q.id)).prompt,
        options: OPTIONS,
        correctOptionIds: ["b"],
        explanation: "The answer is B.",
      } as never,
    });

    const accepted = await acceptRewrite(db, alice.id, rewrite.id, {
      confirmed: true,
      as: "new_question",
    });
    expect(accepted.question.id).not.toBe(q.id);
    const decisions = await db
      .select()
      .from(contentReviewDecisions)
      .where(
        and(
          eq(contentReviewDecisions.questionRevisionId, accepted.question.revisionId),
          eq(contentReviewDecisions.decision, "approve"),
        ),
      );
    expect(decisions).toHaveLength(1);
  });
});
