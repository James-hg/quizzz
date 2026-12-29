import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as consentPost } from "@/app/api/ai/consent/route";
import { GET as queueGet } from "@/app/api/courses/[courseId]/review-queue/route";
import { GET as questionsGet } from "@/app/api/question-sets/[setId]/questions/route";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as completePost } from "@/app/api/sessions/[sessionId]/complete/route";
import { POST as helpPost } from "@/app/api/sessions/[sessionId]/help/route";
import { GET as sessionGet, PATCH as sessionPatch } from "@/app/api/sessions/[sessionId]/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { AI_NOTICE_VERSION } from "@/lib/ai-consent";
import { setAiProviderForTesting } from "@/server/ai";
import type { AiProvider } from "@/server/ai/provider";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import { questions } from "@/server/db/schema";
import { resetAiState } from "@/test/ai-state";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
let alice: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
  const consent = await call(consentPost, "/api/ai/consent", alice, {
    body: { noticeVersion: AI_NOTICE_VERSION, accepted: true },
  });
  expect(consent.status).toBeLessThan(300);
});
afterEach(async () => {
  setAiProviderForTesting(undefined);
  await resetAiState(db);
});
afterAll(async () => {
  await deleteUsers(db, [alice.id]);
});

const WRITTEN = ["a", "b", "c", "d", "e", "f"];
const options = WRITTEN.map((id) => ({ id, text: `choice ${id}` }));

async function makeSet(type: "mcq_single" | "mcq_multi") {
  const course = await createCourse(db, alice.id, { title: "CS", subject: "Intro" });
  const set = await createQuestionSet(db, alice.id, course.id, `Order ${randomUUID()}`);
  const correct = type === "mcq_single" ? ["c"] : ["b", "e"];
  const question = await createQuestion(
    db,
    alice.id,
    set.id,
    { type, prompt: "Pick", options, correctOptionIds: correct },
    true,
  );
  return { course, set, question, correct };
}

const start = async (setId: string) =>
  (
    await call(sessionsPost, "/api/sessions", alice, {
      body: { questionSetId: setId, mode: "quiz" },
    })
  ).body.session;
const view = async (sessionId: string) =>
  (await call(sessionGet, "/api/x", alice, { params: { sessionId } })).body.session;
const patch = (sessionId: string, action: "pause" | "resume") =>
  call(sessionPatch, "/api/x", alice, { method: "PATCH", body: { action }, params: { sessionId } });
const complete = (sessionId: string) =>
  call(completePost, "/api/x", alice, { body: {}, params: { sessionId } });
const answer = (sessionId: string, questionId: string, selectedOptionIds: string[]) =>
  call(answerPost, "/api/x", alice, {
    body: {
      questionId,
      response: { kind: "options", selectedOptionIds },
      idempotencyKey: `key-${randomUUID()}`,
    },
    params: { sessionId },
  });
const ids = (question: { options: { id: string }[] }) => question.options.map((o) => o.id);

describe.each(["mcq_single", "mcq_multi"] as const)("%s", (type) => {
  it("is graded by choice id, whatever order is shown", async () => {
    const { set, question, correct } = await makeSet(type);
    const right = await start(set.id);
    expect(ids(right.current).sort()).toEqual(WRITTEN);
    const marked = await answer(right.id, question.id, [...correct].reverse());
    expect(marked.body.result.outcome).toBe("correct");
    await complete(right.id);

    const wrong = await start(set.id);
    // The choice in the first place shown that is not a right one.
    const other = ids(wrong.current).find((id) => !correct.includes(id))!;
    expect((await answer(wrong.id, question.id, [other])).body.result.outcome).toBe("incorrect");
  });
});

describe("the order of a session item", () => {
  it("stays through a reload, a pause and the review", async () => {
    const { set, question, correct } = await makeSet("mcq_single");
    const session = await start(set.id);
    const shown = ids(session.current);
    expect(ids((await view(session.id)).current)).toEqual(shown);
    await patch(session.id, "pause");
    await patch(session.id, "resume");
    expect(ids((await view(session.id)).current)).toEqual(shown);

    await answer(session.id, question.id, correct);
    await complete(session.id);
    expect(ids((await view(session.id)).items[0].question)).toEqual(shown);
  });

  it("changes from session to session", async () => {
    const { set } = await makeSet("mcq_single");
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const session = await start(set.id);
      seen.add(ids(session.current).join());
      await complete(session.id);
    }
    // With 720 orders, six sessions that all match would mean nothing is shuffled.
    expect(seen.size).toBeGreaterThan(1);
  });

  it("leaves the written order to the editor and the review queue", async () => {
    const live = await makeSet("mcq_single");
    await complete((await start(live.set.id)).id);
    const editor = await call(questionsGet, "/api/x", alice, { params: { setId: live.set.id } });
    expect(ids(editor.body.questions[0])).toEqual(WRITTEN);

    // An unreviewed AI question, which is what the review queue lists.
    const [row] = await db
      .insert(questions)
      .values({ questionSetId: live.set.id, position: 1, status: "excluded" })
      .returning();
    await addRevision(db, row!.id, {
      type: "mcq_single",
      prompt: "Draft",
      codeSnippet: null,
      explanation: null,
      options,
      answerKey: { kind: "options", correctOptionIds: ["c"] },
      exercise: null,
      answerNotes: null,
      origin: "ai_proposed",
      evidenceStatus: "generated_unreviewed",
      createdBy: alice.id,
    });
    const queue = await call(queueGet, "/api/x", alice, { params: { courseId: live.course.id } });
    expect(ids(queue.body.questions[0].question)).toEqual(WRITTEN);
  });

  it("is the order the tutor is told", async () => {
    let prompt = "";
    let system = "";
    const provider: AiProvider = {
      name: "gemini",
      async generateText() {
        throw new Error("not used");
      },
      streamText() {
        throw new Error("not used");
      },
      async generateStructured(input, schema, sent) {
        prompt = JSON.stringify(input);
        system = sent?.system ?? "";
        return schema.parse({
          text: "Think about what each one does.",
          level: "conceptual_hint",
          citedSegmentIds: [],
          sourceSupported: false,
        });
      },
    };
    setAiProviderForTesting(provider);

    const { set, question } = await makeSet("mcq_single");
    const session = await start(set.id);
    const help = await call(helpPost, "/api/x", alice, {
      body: { questionId: question.id, action: "small_hint" },
      params: { sessionId: session.id },
    });
    expect(help.status).toBe(200);
    // Where each choice's text appears in what was sent, in the order shown.
    const places = session.current.options.map((o: { text: string }) => prompt.indexOf(o.text));
    expect(places).not.toContain(-1);
    expect(places).toEqual([...places].sort((a, b) => a - b));
    expect(system).toContain("name a choice by its text");
  });
});
