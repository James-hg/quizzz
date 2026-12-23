import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-lesson-paths-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as generatePost } from "@/app/api/ai/generate-from-material/route";
import { POST as approvePost } from "@/app/api/courses/[courseId]/review-queue/approve-selected/route";
import { GET as queueGet } from "@/app/api/courses/[courseId]/review-queue/route";
import { POST as uploadPost } from "@/app/api/courses/[courseId]/imports/route";
import { PATCH as itemPatch } from "@/app/api/imports/[importId]/items/[itemId]/route";
import { POST as publishPost } from "@/app/api/imports/[importId]/publish/route";
import { POST as advancePost } from "@/app/api/jobs/[jobId]/advance/route";
import { POST as lessonPost } from "@/app/api/lessons/route";
import { PUT as tagPut } from "@/app/api/questions/[questionId]/concepts/route";
import { DisabledProvider } from "@/server/ai/disabled";
import { GeminiProvider } from "@/server/ai/gemini";
import { setAiProviderForTesting } from "@/server/ai/index";
import { createConcept } from "@/server/concepts/service";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion, listQuestions } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { grantAiConsent, resetAiState } from "@/test/ai-state";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

/**
 * The "unavailable" message of Learn a topic tells the student how to get there. Each thing it
 * suggests is done here, through the same routes the pages use.
 */

const db = getDb();
let alice: TestUser;
let courseId: string;
let topicId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  await grantAiConsent(db, alice.id);
});
beforeEach(async () => {
  courseId = (await createCourse(db, alice.id, { title: `C ${Math.random()}`, subject: "CS" })).id;
  topicId = (
    await createConcept(db, alice.id, courseId, {
      name: "Slicing",
      description: "",
      methodTags: [],
    })
  ).id;
});
afterEach(async () => {
  setAiProviderForTesting(undefined);
  await resetAiState(db);
});
afterAll(async () => {
  await deleteUsers(db, [alice.id]);
  await rm(storageDir, { recursive: true, force: true });
});

async function upload(name: string, content: string | Buffer) {
  const form = new FormData();
  form.set("file", new File([new Uint8Array(Buffer.from(content))], name));
  const response = await uploadPost(
    new Request("http://localhost:3000/x", {
      method: "POST",
      headers: { cookie: alice.cookie, origin: "http://localhost:3000" },
      body: form,
    }),
    { params: Promise.resolve({ courseId }) },
  );
  expect(response.status).toBe(201);
  return (await response.json()).import;
}

const start = () => call(lessonPost, "/x", alice, { body: { conceptId: topicId } });

async function tag(questionIds: string[]) {
  for (const questionId of questionIds) {
    const res = await call(tagPut, "/x", alice, {
      method: "PUT",
      body: { concepts: [{ conceptId: topicId, role: "primary" }] },
      params: { questionId },
    });
    expect(res.status, res.text).toBe(200);
  }
}

async function handWritten() {
  const setId = (await createQuestionSet(db, alice.id, courseId, "Mine")).id;
  const ids = [];
  for (const prompt of ["What is 'abcd'[1:3]?", "What is 'abcd'[:2]?"]) {
    const question = await createQuestion(
      db,
      alice.id,
      setId,
      { type: "short_answer", prompt, accepted: ["x"], caseSensitive: false },
      true,
    );
    ids.push(question.id);
  }
  return ids;
}

const NOTES =
  "A slice stops before its end index, so the end itself is left out.\n\n" +
  "A slice with no start begins at the first character of the string.\n";

describe("what the unavailable message suggests", () => {
  it("never suggests linking passages, and offers AI drafting only when AI is on", async () => {
    await tag(await handWritten());

    setAiProviderForTesting(new DisabledProvider());
    const off = (await start()).body;
    expect(off.available).toBe(false);
    expect(off.reason).not.toMatch(/link/i);
    expect(off.reason).toMatch(/Import a quiz .*in bold.*Topics page/);
    expect(off.reason).not.toMatch(/AI/);

    setAiProviderForTesting(new GeminiProvider({ apiKey: "k", model: "m" }));
    expect((await start()).body.reason).toMatch(/draft questions from them with AI, approve/);
  });

  it("does not claim that importing notes helps hand-written questions", async () => {
    await tag(await handWritten());
    await upload("notes.txt", NOTES);
    expect((await start()).body.available).toBe(false);
  });

  const MARKDOWN =
    "1. What is 'abcd'[1:3]?\n   - **bc**\n   - abc\n\n2. What is 'abcd'[:2]?\n   - **ab**\n   - a\n";
  it.each([
    ["Markdown", "quiz.md", async () => Buffer.from(MARKDOWN)],
    ["Word", "quiz.docx", () => readFile("fixtures/docx/numbered-list.docx")],
    ["PDF", "quiz.pdf", () => readFile("fixtures/pdf/mcq-single-column.pdf")],
    ["PowerPoint", "quiz.pptx", () => readFile("fixtures/pptx/quiz.pptx")],
  ])(
    "works: import a %s quiz, publish it and give its questions the topic",
    async (_, name, file) => {
      const draft = await upload(name, await file());
      // Those with an answer marked: the others are published excluded until one is set.
      const answered = draft.items.filter(
        (item: { payload: { correctOptionIds?: string[] } }) =>
          item.payload.correctOptionIds?.length,
      );
      expect(answered.length).toBeGreaterThanOrEqual(2);
      for (const item of answered) {
        const res = await call(itemPatch, "/x", alice, {
          method: "PATCH",
          body: { decision: "accepted" },
          params: { importId: draft.id, itemId: item.id },
        });
        expect(res.status, res.text).toBe(200);
      }
      const published = await call(publishPost, "/x", alice, {
        body: { title: "Quiz" },
        params: { importId: draft.id },
      });
      expect(published.status, published.text).toBeLessThan(300);
      const made = await listQuestions(db, alice.id, published.body.questionSetId);
      await tag(made.map((q) => q.id));

      const lesson = await start();
      expect(lesson.status, lesson.text).toBe(201);
      expect(lesson.body.lesson.predictions.length).toBeGreaterThanOrEqual(2);
    },
  );

  it("works: draft questions from notes with AI, approve them and give them the topic", async () => {
    const draft = await upload("notes.txt", NOTES);
    const proposal = (prompt: string, excerpt: string, source: string) => ({
      prompt,
      options: ["Left out", "Included", "An error", "Repeated"],
      correctIndex: 0,
      explanation: "The notes say so.",
      sources: [source],
      excerpt,
    });
    const reply = {
      questions: [
        proposal("What happens to the end index?", "the end itself is left out", "S1"),
        proposal("Where does a slice with no start begin?", "begins at the first character", "S2"),
      ],
    };
    setAiProviderForTesting(
      new GeminiProvider({
        apiKey: "key-from-test",
        model: "gemini-test",
        fetch: (async () =>
          new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: JSON.stringify(reply) }] } }],
            }),
          )) as unknown as typeof fetch,
      }),
    );

    const started = await call(generatePost, "/x", alice, {
      body: { sourceDocumentId: draft.source.id, count: 3 },
    });
    expect(started.status, started.text).toBe(202);
    let status = "queued";
    for (let i = 0; i < 20 && ["queued", "running"].includes(status); i++) {
      const res = await call(advancePost, "/x", alice, {
        method: "POST",
        params: { jobId: started.body.job.id },
      });
      status = res.body.job.status;
    }
    expect(status).toBe("succeeded");

    // Before approval they are not playable, so the lesson is still unavailable.
    const made = await listQuestions(db, alice.id, started.body.questionSetId);
    expect(made).toHaveLength(2);
    await tag(made.map((q) => q.id));
    expect((await start()).body.available).toBe(false);

    const queue = await call(queueGet, "/x", alice, { params: { courseId } });
    const approved = await call(approvePost, "/x", alice, {
      body: {
        confirmed: true,
        revisionIds: queue.body.questions.map(
          (item: { question: { revisionId: string } }) => item.question.revisionId,
        ),
      },
      params: { courseId },
    });
    expect(approved.status, approved.text).toBe(200);

    const lesson = await start();
    expect(lesson.status, lesson.text).toBe(201);
    expect(lesson.body.lesson.predictions).toHaveLength(2);
  });
});
