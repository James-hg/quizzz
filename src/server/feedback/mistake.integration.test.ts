import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as completePost } from "@/app/api/sessions/[sessionId]/complete/route";
import { GET as sessionGet } from "@/app/api/sessions/[sessionId]/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { QUESTION_TYPES, type QuestionType } from "@/lib/exercise-types";
import type { QuestionResponse } from "@/lib/schemas";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const db = getDb();
let alice: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
});
afterAll(async () => {
  await deleteUsers(db, [alice.id]);
});

const CODE = "x = 1\ny = 2\nprint(x - y)";
const FIXED = "x = 1\ny = 2\nprint(x + y)";

const options = [
  { id: "a", text: "A" },
  { id: "b", text: "B" },
  { id: "c", text: "C" },
];

/** For every type: a question, a wrong answer, and what is said while a retry is pending. */
const CASES: Record<
  QuestionType,
  {
    content: Record<string, unknown>;
    wrong: QuestionResponse;
    verdict: unknown;
    full: Record<string, unknown> | null;
  }
> = {
  mcq_single: {
    content: { options, correctOptionIds: ["b"] },
    wrong: { kind: "options", selectedOptionIds: ["a"] },
    verdict: { kind: "wrong_choice", optionId: "a" },
    full: { kind: "wrong_choice", optionId: "a" },
  },
  mcq_multi: {
    content: { options, correctOptionIds: ["b", "c"] },
    wrong: { kind: "options", selectedOptionIds: ["a", "b"] },
    verdict: { kind: "wrong_choices", several: true },
    full: { kind: "wrong_choices", several: true, wrongOptionIds: ["a"], missed: 1 },
  },
  short_answer: {
    content: { accepted: ["SecretName"], caseSensitive: true },
    wrong: { kind: "text", text: "secretname" },
    verdict: null,
    full: { kind: "capitals_or_spacing", differs: "capitals" },
  },
  fill_blank: {
    content: { blanks: [["secretBlankOne"], ["secretBlankTwo"]] },
    wrong: { kind: "blanks", values: ["secretBlankOne", "nope"] },
    verdict: { kind: "wrong_blanks", blanks: [2], total: 2 },
    full: { kind: "wrong_blanks", blanks: [2], total: 2 },
  },
  output_prediction: {
    content: { accepted: ["first\nsecretSecondLine"] },
    wrong: { kind: "text", text: "first\nnope" },
    verdict: { kind: "output_line", line: 2, lengthDiffers: false },
    full: {
      kind: "output_line",
      line: 2,
      lengthDiffers: false,
      missing: 0,
      extra: 0,
      expected: "secretSecondLine",
      got: "nope",
    },
  },
  parsons: {
    content: {
      lines: [
        { id: "p", text: "one", indent: 0 },
        { id: "q", text: "two", indent: 0 },
        { id: "r", text: "three", indent: 0 },
        { id: "s", text: "four", indent: 0 },
      ],
    },
    wrong: { kind: "order", lineIds: ["p", "r", "q", "s"], indents: [0, 0, 0, 0] },
    verdict: { kind: "line_order", line: 2, missing: 0 },
    full: { kind: "line_order", line: 2, missing: 0 },
  },
  bug_fix: {
    content: { codeSnippet: CODE, bugLines: [3], fixes: [FIXED] },
    wrong: { kind: "code_fix", code: FIXED, selectedLines: [1] },
    verdict: { kind: "wrong_line", lines: [1], unchanged: false },
    full: { kind: "wrong_line", lines: [1], unchanged: false },
  },
  write_code: {
    content: {
      language: "python",
      solution: "print(3)",
      tests: [{ id: "t1", name: "prints three", kind: "io", stdin: "", expected: "3" }],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "1" },
    },
    wrong: {
      kind: "code_run",
      code: "print(4)",
      results: [{ testId: "t1", passed: false, got: "4" }],
      runnerVersion: "1",
    },
    // Code the student runs themselves is never retried, so there is no pending retry.
    verdict: undefined,
    full: {
      kind: "failing_test",
      name: "prints three",
      input: "",
      expected: "3",
      got: "4",
      shortened: false,
      problem: null,
    },
  },
};

/** Text that only the answer keys above hold. */
const SECRETS = ["SecretName", "secretSecondLine", "secretBlankTwo", "print(x + y)\\n"];

async function makeSet(types: readonly QuestionType[]) {
  const course = await createCourse(db, alice.id, { title: "CS", subject: "Intro" });
  const set = await createQuestionSet(db, alice.id, course.id, `Mistakes ${randomUUID()}`);
  const typeOf = new Map<string, QuestionType>();
  for (const type of types) {
    const question = await createQuestion(
      db,
      alice.id,
      set.id,
      // The content matches its type; the compiler cannot follow that through the table.
      { type, prompt: `A ${type} question`, ...CASES[type].content } as Parameters<
        typeof createQuestion
      >[3],
      true,
    );
    typeOf.set(question.id, type);
  }
  return { course, set, typeOf };
}

const view = async (sessionId: string) =>
  (await call(sessionGet, "/api/x", alice, { params: { sessionId } })).body.session;

const answer = (
  sessionId: string,
  questionId: string,
  response: QuestionResponse,
  more: { pass?: 1 | 2; idempotencyKey?: string } = {},
) =>
  call(answerPost, "/api/x", alice, {
    body: { questionId, response, idempotencyKey: `key-${randomUUID()}`, ...more },
    params: { sessionId },
  });

/** A result without the student's own answer, which may of course repeat words of the key. */
const withoutResponse = (result: Record<string, unknown>) => ({ ...result, response: undefined });
const leaks = (result: Record<string, unknown>) =>
  SECRETS.filter((s) => JSON.stringify(withoutResponse(result)).includes(s));

describe("while a retry is pending", () => {
  it("says no correct value, for any type: submit, replay and session view", async () => {
    const { set, typeOf } = await makeSet(QUESTION_TYPES);
    const started = await call(sessionsPost, "/api/sessions", alice, {
      body: { questionSetId: set.id, mode: "quiz", revealMode: "requeue" },
    });
    const sessionId = started.body.session.id;

    for (const [questionId, type] of typeOf) {
      const key = `key-${randomUUID()}`;
      const sent = await answer(sessionId, questionId, CASES[type].wrong, { idempotencyKey: key });
      expect(sent.status).toBe(201);
      const replayed = await answer(sessionId, questionId, CASES[type].wrong, {
        idempotencyKey: key,
      });
      for (const { result } of [sent.body, replayed.body]) {
        if (CASES[type].verdict === undefined) {
          expect(result.disclosure, type).toBe("full");
          expect(result.mistake, type).toEqual(CASES[type].full);
          continue;
        }
        expect(result.disclosure, type).toBe("verdict");
        expect(result.mistake, type).toEqual(CASES[type].verdict);
        expect(leaks(result), type).toEqual([]);
      }
    }

    const items = (await view(sessionId)).items.filter(
      (i: { status: string }) => i.status === "answered",
    );
    expect(items).toHaveLength(QUESTION_TYPES.length);
    for (const item of items) {
      const type = typeOf.get(item.questionId)!;
      if (CASES[type].verdict === undefined) continue;
      expect(item.result.mistake, type).toEqual(CASES[type].verdict);
      expect(leaks(item.result), type).toEqual([]);
    }

    // Once the retry is answered, the first answer is explained in full.
    const [questionId, type] = [...typeOf].find(([, t]) => t === "output_prediction")!;
    await answer(sessionId, questionId, CASES[type].wrong, { pass: 2 });
    const after = (await view(sessionId)).items.find(
      (i: { questionId: string; pass: number }) => i.questionId === questionId && i.pass === 1,
    );
    expect(after.result.mistake).toEqual(CASES[type].full);
  });
});

describe("in an exam", () => {
  it("says nothing until the exam has ended", async () => {
    const { course, typeOf } = await makeSet(QUESTION_TYPES);
    const started = await call(sessionsPost, "/api/sessions", alice, {
      body: { courseId: course.id, mode: "exam", timeBudgetMinutes: 20 },
    });
    expect(started.status).toBe(201);
    const sessionId = started.body.session.id;
    const asked: string[] = started.body.session.items.map(
      (i: { questionId: string }) => i.questionId,
    );
    expect(asked.length).toBeGreaterThan(1);

    for (const questionId of asked) {
      const sent = await answer(sessionId, questionId, CASES[typeOf.get(questionId)!].wrong);
      expect(sent.status).toBe(201);
      if (sent.body.sessionEnded) break;
      expect(sent.body.result.disclosure).toBe("none");
      expect(sent.body.result).not.toHaveProperty("mistake");
      for (const item of (await view(sessionId)).items) {
        expect(item.result ?? {}).not.toHaveProperty("mistake");
      }
    }

    await call(completePost, "/api/x", alice, { body: {}, params: { sessionId } });
    for (const item of (await view(sessionId)).items) {
      if (item.status !== "answered") continue;
      const type = typeOf.get(item.questionId)!;
      expect(item.result.mistake, type).toEqual(CASES[type].full);
    }
  });
});

describe("what a student's program printed", () => {
  it("is shortened and cleaned, never refused", async () => {
    const { set, typeOf } = await makeSet(["write_code"]);
    const started = await call(sessionsPost, "/api/sessions", alice, {
      body: { questionSetId: set.id, mode: "quiz" },
    });
    const [questionId] = typeOf.keys();
    const sent = await answer(started.body.session.id, questionId!, {
      kind: "code_run",
      code: "print('x' * 9999)",
      // NUL and half of a surrogate pair cannot be stored; the cut falls inside an emoji.
      results: [{ testId: "t1", passed: false, got: `\0\ud800${"x".repeat(499)}😀tail` }],
      runnerVersion: "1",
    });
    expect(sent.status).toBe(201);
    expect(sent.body.result.outcome).toBe("incorrect");
    const kept = { got: "x".repeat(499), shortened: true };
    expect(sent.body.result.response.results[0]).toMatchObject(kept);
    expect(sent.body.result.mistake).toMatchObject(kept);
  });
});
