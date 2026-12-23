import { randomUUID } from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { POST as generatePost } from "@/app/api/ai/generate-from-material/route";
import { POST as advancePost } from "@/app/api/jobs/[jobId]/advance/route";
import { setAiProviderForTesting } from "@/server/ai/index";
import { GeminiProvider } from "@/server/ai/gemini";
import { saveProposals } from "@/server/ai/proposals";
import { getDb } from "@/server/db";
import {
  importDraftItems,
  importDrafts,
  questions,
  sourceDocuments,
  sourceSegments,
} from "@/server/db/schema";
import { publishImport } from "@/server/import/publish";
import { generateVariants, saveTemplate } from "@/server/variants/service";
import { grantAiConsent, resetAiState } from "@/test/ai-state";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { createCourse } from "./courses";
import { createQuestionSet } from "./question-sets";
import { createQuestion, listQuestions, reorderQuestions } from "./questions";
import { acceptRewrite, saveRewrite } from "./rewrites";

process.env.AUTH_RATE_LIMIT_MAX = "1000";
const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  await grantAiConsent(db, alice.id);
  courseId = (await createCourse(db, alice.id, { title: "C", subject: "S" })).id;
});
afterAll(async () => {
  setAiProviderForTesting(undefined);
  await resetAiState(db);
  await deleteUsers(db, [alice.id, bob.id]);
});

const mcq = (prompt = `Pick ${randomUUID()}`) => ({
  type: "mcq_single" as const,
  prompt,
  options: [
    { id: "a", text: "one" },
    { id: "b", text: "two" },
  ],
  correctOptionIds: ["a"],
});

const newSet = async () => (await createQuestionSet(db, alice.id, courseId, randomUUID())).id;
const add = (setId: string) => createQuestion(db, alice.id, setId, mcq(), false);
const burst = (setId: string, count = 6) => Array.from({ length: count }, () => add(setId));

async function positionsOf(setId: string) {
  const rows = await db
    .select({ position: questions.position })
    .from(questions)
    .where(eq(questions.questionSetId, setId))
    .orderBy(asc(questions.position));
  return rows.map((r) => r.position);
}
const upTo = (count: number) => Array.from({ length: count }, (_, i) => i);

/** An import draft with accepted questions, ready to publish. */
async function acceptedDraft(count: number) {
  const [document] = await db
    .insert(sourceDocuments)
    .values({
      ownerId: alice.id,
      courseId,
      filename: "quiz.md",
      mimeType: "text/markdown",
      sizeBytes: 1,
      storageKey: `k-${randomUUID()}`,
      sha256: randomUUID(),
      extractionStatus: "extracted",
    })
    .returning();
  const [draft] = await db
    .insert(importDrafts)
    .values({ ownerId: alice.id, courseId, sourceDocumentId: document!.id })
    .returning();
  await db.insert(importDraftItems).values(
    upTo(count).map((position) => ({
      draftId: draft!.id,
      position,
      kind: "question" as const,
      decision: "accepted" as const,
      payload: {
        kind: "question" as const,
        type: "mcq_single" as const,
        prompt: `Imported ${position} ${randomUUID()}`,
        options: [
          { id: "a", text: "one" },
          { id: "b", text: "two" },
        ],
        correctOptionIds: ["a"],
        explanation: null,
        warnings: [],
        anchor: { type: "line" as const, line: position + 1 },
        ordinals: [],
      },
    })),
  );
  return draft!.id;
}

describe("questions added to one set at the same time", () => {
  it("get different positions when written by hand", async () => {
    const setId = await newSet();
    await Promise.all(burst(setId, 12));
    expect(await positionsOf(setId)).toEqual(upTo(12));
  });

  it("get different positions from imports, proposals and rewrites", async () => {
    const setId = await newSet();
    // A rephrasing must keep the question's numbers, so these prompts have none.
    const first = await createQuestion(db, alice.id, setId, mcq("Pick one"), false);
    const rewrite = (prompt: string) =>
      saveRewrite(db, alice.id, first.id, {
        mode: "rephrase",
        baseRevisionId: first.revisionId,
        content: mcq(prompt),
      });
    const rewrites = [
      await rewrite("Choose one"),
      await rewrite("Select one"),
      await rewrite("Mark one"),
    ];
    const drafts = [await acceptedDraft(3), await acceptedDraft(3)];

    await Promise.all([
      ...burst(setId, 3),
      ...rewrites.map((r) =>
        acceptRewrite(db, alice.id, r.id, { confirmed: true, as: "new_question" }),
      ),
      ...drafts.map((id) => publishImport(db, alice.id, id, { questionSetId: setId })),
      saveProposals(db, alice.id, setId, [mcq(), mcq()]),
      saveProposals(db, alice.id, setId, [mcq(), mcq()]),
    ]);
    expect(await positionsOf(setId)).toEqual(upTo(1 + 3 + 3 + 6 + 4));
  });

  it("get different positions from variants", async () => {
    const setId = await newSet();
    const parent = await createQuestion(
      db,
      alice.id,
      setId,
      { type: "short_answer", prompt: "What is 9 // 2?", accepted: ["4"], caseSensitive: false },
      false,
    );
    await saveTemplate(db, alice.id, parent.id, {
      prompt: "What is {a} // {b}?",
      parameters: [
        { name: "a", min: 10, max: 60 },
        { name: "b", min: 2, max: 7 },
      ],
      answer: "a // b",
      distractors: [],
    });
    const results = await Promise.all([
      generateVariants(db, alice.id, parent.id, 3),
      ...burst(setId),
      generateVariants(db, alice.id, parent.id, 3),
    ]);
    expect(results).toHaveLength(8);
    const positions = await positionsOf(setId);
    expect(positions).toEqual(upTo(positions.length));
    expect(positions.length).toBeGreaterThanOrEqual(1 + 6 + 3);
  });

  it("get different positions from questions generated from material", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const [document] = await db
      .insert(sourceDocuments)
      .values({
        ownerId: alice.id,
        courseId,
        filename: "notes.md",
        mimeType: "text/markdown",
        sizeBytes: 1,
        storageKey: `k-${randomUUID()}`,
        sha256: randomUUID(),
        extractionStatus: "extracted",
      })
      .returning();
    await db.insert(sourceSegments).values({
      sourceDocumentId: document!.id,
      ordinal: 0,
      kind: "paragraph",
      text: "The len function returns how many items a list holds. An empty list has length zero.",
      anchor: { line: 1 },
    });
    const generated = {
      questions: [
        {
          prompt: "What does len([]) return?",
          options: ["0", "1", "None", "An error"],
          correctIndex: 0,
          explanation: "An empty list has length zero.",
          sources: ["S1"],
          excerpt: "An empty list has length zero",
        },
      ],
    };
    setAiProviderForTesting(
      new GeminiProvider({
        apiKey: "key-from-test",
        model: "gemini-test",
        fetch: (async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(generated) }] } }],
            }),
          )) as unknown as typeof fetch,
      }),
    );
    const started = await call(generatePost, "/x", alice, {
      body: { sourceDocumentId: document!.id, count: 1 },
    });
    expect(started.status, started.text).toBe(202);
    const { questionSetId, job } = started.body;

    const run = async () => {
      let status = "queued";
      for (let i = 0; i < 20 && ["queued", "running"].includes(status); i++) {
        const res = await call(advancePost, "/x", alice, {
          method: "POST",
          params: { jobId: job.id },
        });
        status = res.body.job.status;
      }
      return status;
    };
    const [status] = await Promise.all([run(), ...burst(questionSetId, 12)]);
    expect(status).toBe("succeeded");
    expect(await positionsOf(questionSetId)).toEqual(upTo(13));
  });

  it("can be reordered while others are added, without a deadlock", async () => {
    const setId = await newSet();
    const first = await createQuestion(db, alice.id, setId, mcq("Pick one"), false);
    await add(setId);
    await add(setId);
    const rewrite = await saveRewrite(db, alice.id, first.id, {
      mode: "rephrase",
      baseRevisionId: first.revisionId,
      content: mcq("Choose one"),
    });
    for (let i = 0; i < 5; i++) {
      const ids = (await listQuestions(db, alice.id, setId)).map((q) => q.id).reverse();
      const results = await Promise.allSettled([
        reorderQuestions(db, alice.id, setId, ids),
        i === 0
          ? acceptRewrite(db, alice.id, rewrite.id, { confirmed: true, as: "new_question" })
          : add(setId),
      ]);
      // The reorder may be told its list is out of date; nothing else may go wrong.
      for (const result of results) {
        if (result.status === "rejected") expect(result.reason).toMatchObject({ status: 400 });
      }
      const positions = await positionsOf(setId);
      expect(new Set(positions).size).toBe(positions.length);
    }
  });
});

describe("a set that already has repeated positions", () => {
  it("shows the same order every time, and can be reordered", async () => {
    const setId = await newSet();
    const made = [await add(setId), await add(setId), await add(setId), await add(setId)];
    await db.update(questions).set({ position: 1 }).where(eq(questions.questionSetId, setId));
    const oldest = made.map((q) => q.id);
    for (let i = 0; i < 3; i++) {
      // Rewriting a row moves it in the table, which changes the order of an unsorted tie.
      await db.update(questions).set({ status: "active" }).where(eq(questions.id, oldest[i]!));
      expect((await listQuestions(db, alice.id, setId)).map((q) => q.id)).toEqual(oldest);
    }
    const reversed = [...oldest].reverse();
    const reordered = await reorderQuestions(db, alice.id, setId, reversed);
    expect(reordered.map((q) => q.id)).toEqual(reversed);
    expect(await positionsOf(setId)).toEqual(upTo(4));
  });

  it("is still only its owner's to reorder", async () => {
    const setId = await newSet();
    const question = await add(setId);
    await expect(reorderQuestions(db, bob.id, setId, [question.id])).rejects.toMatchObject({
      status: 404,
    });
  });
});
