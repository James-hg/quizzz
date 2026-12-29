import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { strFromU8, unzipSync } from "fflate";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POST as explainPost } from "@/app/api/attempts/[attemptId]/explain/route";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { GET as resultsGet } from "@/app/api/sessions/[sessionId]/results/route";
import { GET as sessionGet } from "@/app/api/sessions/[sessionId]/route";
import type { QuestionResponse } from "@/lib/schemas";
import { exportAccount } from "@/server/account/service";
import { setAiProviderForTesting } from "@/server/ai";
import type { AiProvider } from "@/server/ai/provider";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import {
  createQuestion,
  getQuestion,
  listQuestions,
  listRevisions,
  shuffleOptions,
  updateQuestion,
} from "@/server/content/questions";
import { acceptRewrite, saveRewrite } from "@/server/content/rewrites";
import { rejectRevision } from "@/server/content-checks/review";
import { getDb } from "@/server/db";
import { aiUsage } from "@/server/db/schema";
import { courseProgress } from "@/server/progress/service";
import { startOrResumeCourseSession } from "@/server/sessions/course-session";
import { completeSession, startOrResumeSession } from "@/server/sessions/service";
import { joinShare, publishSet } from "@/server/sharing/service";
import { getStorage } from "@/server/storage";
import { grantAiConsent, resetAiState } from "@/test/ai-state";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  await grantAiConsent(db, alice.id);
});
afterEach(async () => {
  setAiProviderForTesting(undefined);
  await resetAiState(db);
  await db.delete(aiUsage).where(inArray(aiUsage.userId, [alice.id]));
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

// Every note carries "NOTE:", so one search finds any of them in a payload.
const STACK = "NOTE: a stack hands back the newest item first.";
const TREE = "NOTE: a tree has no single first item.";

const queue = {
  type: "mcq_single",
  prompt: "Which structure is first-in first-out?",
  options: [
    { id: "a", text: "A stack" },
    { id: "b", text: "A queue" },
    { id: "c", text: "A tree" },
  ],
  correctOptionIds: ["b"],
  choiceNotes: { a: STACK, c: TREE },
};

const short = {
  type: "short_answer",
  prompt: "Which function counts the items of a list?",
  accepted: ["len"],
  wrongAnswers: [
    { answer: "count", note: "NOTE: count asks how often one value appears." },
    { answer: "size", note: "NOTE: lists have no size; the one you want is len." },
  ],
};

async function makeSet(questions: unknown[], courseId?: string) {
  const inCourse =
    courseId ??
    (await createCourse(db, alice.id, { title: `CS ${randomUUID()}`, subject: "S" })).id;
  const set = await createQuestionSet(db, alice.id, inCourse, `Set ${randomUUID()}`);
  const made = [];
  for (const q of questions) {
    made.push(await createQuestion(db, alice.id, set.id, q as never, true));
  }
  return { set, courseId: inCourse, questions: made };
}

type Mode = "each" | "requeue" | "end";

async function session(revealMode: Mode, questions: unknown[]) {
  const made = await makeSet(questions);
  const { session: view } = await startOrResumeSession(db, alice.id, made.set.id, revealMode);
  return { ...made, id: view.id, order: view.items.map((i) => i.questionId) };
}

const pick = (...selectedOptionIds: string[]): QuestionResponse => ({
  kind: "options",
  selectedOptionIds,
});
const typed = (text: string): QuestionResponse => ({ kind: "text", text });

async function answer(
  sessionId: string,
  questionId: string,
  response: QuestionResponse,
  pass: 1 | 2 = 1,
) {
  const result = await call(answerPost, "/api/x", alice, {
    body: { questionId, response, idempotencyKey: `key-${randomUUID()}`, pass },
    params: { sessionId },
  });
  expect(result.status, result.text).toBeLessThan(300);
  return result;
}

const view = (sessionId: string) => call(sessionGet, "/api/x", alice, { params: { sessionId } });
const report = (sessionId: string) => call(resultsGet, "/api/x", alice, { params: { sessionId } });

const notesOf = (items: { pass: number; result?: { notes?: unknown } }[], pass = 1) =>
  items.find((i) => i.pass === pass)?.result?.notes;

describe("what a student is sent", () => {
  it("has no note before the answer, and only the picked choice's note after it", async () => {
    const s = await session("each", [queue]);
    const before = await view(s.id);
    expect(before.text).not.toContain("NOTE:");
    expect(before.text).not.toContain("answerNotes");

    const sent = await answer(s.id, s.order[0]!, pick("a"));
    expect(sent.body.result.notes).toEqual([{ note: STACK }]);
    expect(sent.text).not.toContain(TREE);
    expect((await view(s.id)).text).not.toContain(TREE);
  });

  it("has no note for a right answer or for a wrong answer nobody wrote about", async () => {
    const s = await session("each", [queue, short]);
    const [mcq, text] = [s.questions[0]!.id, s.questions[1]!.id];
    const answers = { [mcq]: pick("b"), [text]: typed("length") };
    for (const id of s.order) {
      const sent = await answer(s.id, id, answers[id]!);
      expect(sent.body.result.notes).toBeUndefined();
      expect(sent.text).not.toContain("NOTE:");
    }
  });

  it("matches typed answers and blanks the way they are graded", async () => {
    const output = {
      type: "output_prediction",
      prompt: "What does it print?",
      codeSnippet: "for i in range(2):\n    print(i)",
      accepted: ["0\n1"],
      wrongAnswers: [{ answer: "1\n2", note: "NOTE: range starts at 0." }],
    };
    const blanks = {
      type: "fill_blank",
      prompt: "___ i ___ range(3):",
      blanks: [["for"], ["in"]],
      wrongBlankAnswers: [
        { blank: 0, answer: "While", note: "NOTE: while takes a condition." },
        { blank: 1, answer: "of", note: "NOTE: of is JavaScript." },
      ],
    };
    const s = await session("each", [short, output, blanks]);
    const [a, b, c] = s.questions.map((q) => q.id);
    const answers = {
      [a!]: typed("  Count. "),
      [b!]: typed("1  \n2\n\n"),
      [c!]: { kind: "blanks", values: ["while", "in"] } as QuestionResponse,
    };
    const shown: Record<string, unknown> = {};
    for (const id of s.order) {
      shown[id] = (await answer(s.id, id, answers[id]!)).body.result.notes;
    }
    expect(shown[a!]).toEqual([{ note: short.wrongAnswers[0]!.note }]);
    expect(shown[b!]).toEqual([{ note: output.wrongAnswers[0]!.note }]);
    expect(shown[c!]).toEqual([{ note: "NOTE: while takes a condition.", blank: 1 }]);
  });

  it("says nothing during an exam, and everything it should once the exam ends", async () => {
    const made = await makeSet([queue]);
    const { session: exam } = await startOrResumeCourseSession(db, alice.id, {
      courseId: made.courseId,
      mode: "exam",
      timeBudgetMinutes: 20,
    });
    const sent = await answer(exam.id, made.questions[0]!.id, pick("a"));
    expect(sent.text).not.toContain("NOTE:");
    expect((await view(exam.id)).text).not.toContain("NOTE:");
    expect((await report(exam.id)).status).toBe(409);

    await completeSession(db, alice.id, exam.id);
    const after = await view(exam.id);
    expect(notesOf(after.body.session.items)).toEqual([{ note: STACK }]);
    expect(after.text).not.toContain(TREE);
    expect((await report(exam.id)).text).not.toContain(TREE);
  });
});

describe("while a retry is to come", () => {
  it("holds back a note that gives the answer away until the retry is done", async () => {
    const s = await session("requeue", [short]);
    const first = await answer(s.id, s.order[0]!, typed("size"));
    expect(first.body.result.disclosure).toBe("verdict");
    expect(first.body.result.notes).toBeUndefined();
    expect(first.text).not.toContain("NOTE:");
    expect((await view(s.id)).text).not.toContain("NOTE:");

    await answer(s.id, s.order[0]!, typed("len"), 2);
    expect(notesOf((await view(s.id)).body.session.items)).toEqual([
      { note: short.wrongAnswers[1]!.note },
    ]);
  });

  it("shows a note that gives nothing away at once", async () => {
    const s = await session("requeue", [short]);
    const first = await answer(s.id, s.order[0]!, typed("count"));
    expect(first.body.result.disclosure).toBe("verdict");
    expect(first.body.result.notes).toEqual([{ note: short.wrongAnswers[0]!.note }]);
  });

  it("holds back a note that names a choice by a letter", async () => {
    const lettered = { ...queue, choiceNotes: { a: "NOTE: B is correct, because of order." } };
    const s = await session("requeue", [lettered]);
    const first = await answer(s.id, s.order[0]!, pick("a"));
    expect(first.text).not.toContain("NOTE:");
  });

  it("does not say which of several picks was wrong", async () => {
    const several = { ...queue, type: "mcq_multi", correctOptionIds: ["b"] };
    const s = await session("requeue", [several]);
    const first = await answer(s.id, s.order[0]!, pick("a", "b"));
    expect(first.text).not.toContain("NOTE:");
    const second = await answer(s.id, s.order[0]!, pick("a", "b"), 2);
    expect(second.body.result.notes).toEqual([{ note: STACK, optionId: "a" }]);
  });
});

describe('notes and "Why was I wrong?"', () => {
  function model() {
    const prompts: string[] = [];
    setAiProviderForTesting({
      name: "gemini",
      async generateStructured(input, schema) {
        prompts.push(typeof input === "string" ? input : "");
        return schema.parse({
          likelyThinking: "You may have mixed up two structures.",
          whyItFails: "Look at which item comes out first.",
          checkNextTime: "Ask which item leaves first.",
          citedSegmentIds: [],
          sourceSupported: false,
        });
      },
    } as Partial<AiProvider> as AiProvider);
    return prompts;
  }
  const explain = async (attemptId: string) => {
    const result = await call(explainPost, "/api/x", alice, {
      method: "POST",
      params: { attemptId },
    });
    expect(result.status, result.text).toBe(200);
  };

  it("passes the note for the answer given, and no other, to the model", async () => {
    const prompts = model();
    const s = await session("each", [queue]);
    const sent = await answer(s.id, s.order[0]!, pick("a"));
    await explain(sent.body.result.attemptId);
    expect(prompts[0]).toContain(STACK);
    expect(prompts[0]).not.toContain(TREE);
  });

  it("does not pass a note that is being held back", async () => {
    const prompts = model();
    const s = await session("requeue", [short]);
    const sent = await answer(s.id, s.order[0]!, typed("size"));
    await explain(sent.body.result.attemptId);
    expect(prompts[0]).not.toContain("NOTE:");
  });
});

describe("paths that copy a question", () => {
  const choiceNotes = queue.choiceNotes;
  const notesNow = async (questionId: string, userId = alice.id) =>
    (await getQuestion(db, userId, questionId)).answerNotes;

  it("keep the notes through an edit, a shuffle and a rejection", async () => {
    const { questions } = await makeSet([queue]);
    const id = questions[0]!.id;
    await updateQuestion(db, alice.id, id, { prompt: "Which one is FIFO?" });
    expect(await notesNow(id)).toEqual({ choices: choiceNotes });
    await shuffleOptions(db, alice.id, id);
    expect(await notesNow(id)).toEqual({ choices: choiceNotes });
    await rejectRevision(db, alice.id, (await getQuestion(db, alice.id, id)).revisionId);
    expect(await notesNow(id)).toEqual({ choices: choiceNotes });
  });

  it("drop the note of a choice that is removed or becomes correct", async () => {
    const { questions } = await makeSet([queue]);
    const id = questions[0]!.id;
    await updateQuestion(db, alice.id, id, { options: queue.options.slice(0, 2) });
    expect(await notesNow(id)).toEqual({ choices: { a: STACK } });
    await updateQuestion(db, alice.id, id, { correctOptionIds: ["a"] });
    expect(await notesNow(id)).toBeNull();
    // The earlier revisions are as they were.
    const [first] = await listRevisions(db, alice.id, id);
    expect(first!.answerNotes).toEqual({ choices: choiceNotes });
  });

  it("clear the notes when the editor sends none", async () => {
    const { questions } = await makeSet([queue, short]);
    await updateQuestion(db, alice.id, questions[0]!.id, { choiceNotes: {} });
    await updateQuestion(db, alice.id, questions[1]!.id, { wrongAnswers: [] });
    expect(await notesNow(questions[0]!.id)).toBeNull();
    expect(await notesNow(questions[1]!.id)).toBeNull();
  });

  it.each(["revision", "new_question"] as const)(
    "keep the notes when a rewrite is accepted as a %s",
    async (as) => {
      const { questions } = await makeSet([queue]);
      const question = questions[0]!;
      const rewrite = await saveRewrite(db, alice.id, question.id, {
        mode: "add_explanation",
        baseRevisionId: question.revisionId,
        content: { ...queue, explanation: "Items leave in the order they arrived." } as never,
      });
      const accepted = await acceptRewrite(db, alice.id, rewrite.id, { confirmed: true, as });
      expect(accepted.question.answerNotes).toEqual({ choices: choiceNotes });
    },
  );

  it("keep the notes when a set is shared and joined", async () => {
    const { set } = await makeSet([queue, short]);
    const { share } = await publishSet(db, alice.id, set.id);
    const joined = await joinShare(db, getStorage(), bob.id, share!.code, { newCourse: true });
    const copies = await listQuestions(db, bob.id, joined.questionSetId);
    expect(copies.map((q) => q.answerNotes)).toEqual([
      { choices: choiceNotes },
      { answers: short.wrongAnswers },
    ]);
  });

  it("put the notes in the account export", async () => {
    await makeSet([queue]);
    const files = unzipSync(await exportAccount(db, alice.id));
    expect(strFromU8(files["data/question_revisions.json"]!)).toContain(STACK);
  });
});

describe("changing only a note", () => {
  it("makes a new revision and leaves earlier answers counted", async () => {
    const s = await session("each", [queue]);
    const id = s.order[0]!;
    await answer(s.id, id, pick("b"));
    const before = await getQuestion(db, alice.id, id);
    const after = await updateQuestion(db, alice.id, id, {
      choiceNotes: { a: "NOTE: rewritten." },
    });
    expect(after.revisionNumber).toBe(before.revisionNumber + 1);
    const progress = await courseProgress(db, alice.id, s.courseId);
    expect(progress.overall).toMatchObject({ independent: 1, outdated: 0 });
  });
});
