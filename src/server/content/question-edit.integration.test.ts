import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as editPost } from "@/app/api/question-revisions/[revisionId]/edit/route";
import { GET as questionGet, PATCH as questionPatch } from "@/app/api/questions/[questionId]/route";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import {
  QUESTION_TYPES,
  contentFields,
  exerciseType,
  type QuestionType,
} from "@/lib/exercise-types";
import { contentToRevision, questionContentSchema, revisionToContentInput } from "@/lib/schemas";
import { getDb } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import { attempts, questionRevisions, questions } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { createCourse } from "./courses";
import { createQuestionSet } from "./question-sets";
import { createQuestion, listRevisions } from "./questions";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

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

const check = (ids: string[]) => ({ passedTestIds: ids, runnerVersion: "test-runner" });

/**
 * One case per type: the question as created, and an edit that changes every editable field. A
 * record over every type, so a new type without a case here does not compile.
 */
const CASES: {
  [T in QuestionType]: { create: Record<string, unknown>; edit: Record<string, unknown> };
} = {
  mcq_single: {
    create: {
      type: "mcq_single",
      prompt: "Old prompt",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      correctOptionIds: ["a"],
    },
    edit: {
      choiceNotes: { a: "Why not one" },
      prompt: "New prompt",
      codeSnippet: "new = 1",
      explanation: "New explanation",
      options: [
        { id: "a", text: "one" },
        { id: "c", text: "three" },
      ],
      correctOptionIds: ["c"],
    },
  },
  mcq_multi: {
    create: {
      type: "mcq_multi",
      prompt: "Old prompt",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      correctOptionIds: ["a"],
    },
    edit: {
      choiceNotes: {},
      prompt: "New prompt",
      codeSnippet: "new = 1",
      explanation: "New explanation",
      options: [
        { id: "a", text: "one" },
        { id: "c", text: "three" },
      ],
      correctOptionIds: ["a", "c"],
    },
  },
  short_answer: {
    create: { type: "short_answer", prompt: "Old prompt", accepted: ["old"] },
    edit: {
      wrongAnswers: [{ answer: "old", note: "That was before." }],
      prompt: "New prompt",
      codeSnippet: "new = 1",
      explanation: "New explanation",
      accepted: ["new", "newer"],
      caseSensitive: true,
      nearMiss: true,
      exactWhitespace: true,
    },
  },
  fill_blank: {
    create: { type: "fill_blank", prompt: "Old prompt", blanks: [["old"]] },
    edit: {
      wrongBlankAnswers: [{ blank: 1, answer: "first", note: "It is the second." }],
      prompt: "New prompt",
      codeSnippet: "new = 1",
      explanation: "New explanation",
      blanks: [["new"], ["second"]],
      caseSensitive: true,
      nearMiss: true,
    },
  },
  output_prediction: {
    create: { type: "output_prediction", prompt: "Old prompt", accepted: ["1"] },
    edit: {
      wrongAnswers: [{ answer: "1", note: "That was before." }],
      prompt: "New prompt",
      codeSnippet: "print(2)",
      explanation: "New explanation",
      accepted: ["2"],
      caseSensitive: false,
      nearMiss: true,
      exactWhitespace: true,
    },
  },
  parsons: {
    create: {
      type: "parsons",
      prompt: "Old prompt",
      lines: [
        { id: "a1", text: "old = 1", indent: 0 },
        { id: "a2", text: "print(old)", indent: 0 },
      ],
    },
    edit: {
      prompt: "New prompt",
      codeSnippet: "new = 1",
      explanation: "New explanation",
      lines: [
        { id: "b1", text: "for i in range(3):", indent: 0 },
        { id: "b2", text: "print(i)", indent: 1 },
      ],
      distractors: [{ id: "b3", text: "print(i + 1)" }],
      indentMatters: false,
      alternatives: [{ lineIds: ["b2", "b1"], indents: [1, 0] }],
    },
  },
  bug_fix: {
    create: {
      type: "bug_fix",
      prompt: "Old prompt",
      codeSnippet: "print(0)",
      bugLines: [1],
      fixes: ["print(1)"],
    },
    edit: {
      prompt: "New prompt",
      codeSnippet: "x = 1\nfor i in range(x):\n    print(i)",
      explanation: "New explanation",
      bugLines: [2],
      fixes: ["x = 1\nfor i in range(x + 1):\n    print(i)"],
      askForLine: false,
      ignoreIndentation: true,
    },
  },
  write_code: {
    create: {
      type: "write_code",
      prompt: "Old prompt",
      language: "python",
      solution: "def f():\n    return 1",
      tests: [{ id: "t1", name: "old", kind: "call", functionName: "f", args: [], expected: 1 }],
      referenceCheck: check(["t1"]),
    },
    edit: {
      prompt: "New prompt",
      codeSnippet: "new = 1",
      explanation: "New explanation",
      language: "javascript",
      starterCode: "function g() {}",
      solution: "function g(n) {\n  return n * 2;\n}",
      tests: [
        { id: "t2", name: "doubles", kind: "call", functionName: "g", args: [2], expected: 4 },
      ],
      referenceCheck: check(["t2"]),
    },
  },
};

async function newSet() {
  return createQuestionSet(db, alice.id, courseId, `Set ${randomUUID()}`);
}

async function ownQuestion(type: QuestionType) {
  const set = await newSet();
  const content = questionContentSchema.parse(CASES[type].create);
  const question = await createQuestion(db, alice.id, set.id, content, false);
  return { setId: set.id, question };
}

/** A question that did not come from the owner, so the review queue's edit applies to it. */
async function proposedQuestion(type: QuestionType) {
  const set = await newSet();
  const [question] = await db
    .insert(questions)
    .values({ questionSetId: set.id, position: 0, status: "excluded" })
    .returning();
  const revision = await addRevision(db, question!.id, {
    ...contentToRevision(questionContentSchema.parse(CASES[type].create)),
    origin: "ai_proposed",
    evidenceStatus: "generated_unreviewed",
    createdBy: alice.id,
  });
  return { questionId: question!.id, revisionId: revision.id };
}

const patch = (questionId: string, body: unknown, as: TestUser = alice) =>
  call(questionPatch, "/api/x", as, { method: "PATCH", body, params: { questionId } });
const reviewEdit = (revisionId: string, body: unknown, as: TestUser = alice) =>
  call(editPost, "/api/x", as, { method: "POST", body, params: { revisionId } });

/** What the owner sees when they open the question again. */
async function reopened(questionId: string) {
  const res = await call(questionGet, "/api/x", alice, { params: { questionId } });
  expect(res.status).toBe(200);
  return revisionToContentInput(res.body.question);
}

/** The stored revision the edit should produce, in the same form `reopened` returns. */
function expected(type: QuestionType) {
  const content = questionContentSchema.parse({
    ...CASES[type].create,
    ...CASES[type].edit,
  });
  return revisionToContentInput(contentToRevision(content));
}

/** The check's time is stamped by the server, so it is compared apart from the rest. */
function comparable(input: Record<string, unknown>) {
  const { referenceCheck, ...rest } = input;
  return referenceCheck
    ? { ...rest, referenceCheck: { ...(referenceCheck as object), checkedAt: "stamped" } }
    : rest;
}

describe.each(QUESTION_TYPES)("editing a %s question", (type) => {
  it("changes every editable field its schema has (the case is complete)", () => {
    expect(Object.keys(CASES[type].edit).sort()).toEqual(contentFields(type).sort());
  });

  it("saves every field through PATCH /api/questions/:id", async () => {
    const { question } = await ownQuestion(type);
    const res = await patch(question.id, CASES[type].edit);
    expect(res.status, res.text).toBe(200);
    expect(res.body.question.revisionNumber).toBe(2);
    expect(comparable(await reopened(question.id))).toEqual(comparable(expected(type)));

    const [first] = await listRevisions(db, alice.id, question.id);
    expect(first).toMatchObject({ id: question.revisionId, prompt: "Old prompt" });
    expect(first!.answerKey).toEqual(question.answerKey);
    expect(first!.exercise ?? null).toEqual(question.exercise);
  });

  it("saves every field through POST /api/question-revisions/:id/edit", async () => {
    const { questionId, revisionId } = await proposedQuestion(type);
    const res = await reviewEdit(revisionId, { patch: CASES[type].edit });
    expect(res.status, res.text).toBe(200);
    expect(comparable(await reopened(questionId))).toEqual(comparable(expected(type)));
  });

  it("refuses a field of another type, or an unknown one, on both routes", async () => {
    const other = QUESTION_TYPES.flatMap(contentFields).find(
      (field) => !contentFields(type).includes(field),
    )!;
    const own = await ownQuestion(type);
    const proposed = await proposedQuestion(type);
    for (const body of [
      { [other]: "x" },
      { prompt: "Fine", [other]: "x" },
      { prompt: "Fine", nonsense: true },
    ]) {
      const direct = await patch(own.question.id, body);
      const review = await reviewEdit(proposed.revisionId, { patch: body });
      for (const res of [direct, review]) {
        expect(res.status, res.text).toBe(400);
        expect(res.body.error.code).toBe("validation_error");
        expect(res.body.error.message).toContain(Object.keys(body).at(-1)!);
      }
    }
    expect(await listRevisions(db, alice.id, own.question.id)).toHaveLength(1);
    expect(await listRevisions(db, alice.id, proposed.questionId)).toHaveLength(1);
  });

  it("is not available to another user", async () => {
    const { question } = await ownQuestion(type);
    const proposed = await proposedQuestion(type);
    expect((await patch(question.id, CASES[type].edit, bob)).status).toBe(404);
    expect((await reviewEdit(proposed.revisionId, { patch: CASES[type].edit }, bob)).status).toBe(
      404,
    );
    expect(await listRevisions(db, alice.id, question.id)).toHaveLength(1);
  });
});

describe("changing a question's type", () => {
  it("checks the fields against the new type", async () => {
    const { question } = await ownQuestion("mcq_single");
    const refused = await patch(question.id, {
      type: "short_answer",
      accepted: ["def"],
      options: [{ id: "a", text: "1" }],
    });
    expect(refused.status).toBe(400);

    const res = await patch(question.id, { type: "short_answer", accepted: ["def"] });
    expect(res.status, res.text).toBe(200);
    expect(res.body.question).toMatchObject({ type: "short_answer", options: [] });
  });
});

describe("the reference check of a write-code question", () => {
  const solution = "def f():\n    return 2";
  const tests = [{ id: "t1", name: "new", kind: "call", functionName: "f", args: [], expected: 2 }];

  const exercise = async (questionId: string) => {
    const revisions = await listRevisions(db, alice.id, questionId);
    return exerciseType("write_code").exerciseSchema.parse(revisions.at(-1)!.exercise) as {
      referenceChecked: { at: string; runnerVersion: string } | null;
    };
  };

  it.each([
    ["the solution", { solution }],
    ["the tests", { tests }],
  ])("is needed again when %s change", async (_name, edit) => {
    const { question } = await ownQuestion("write_code");
    const res = await patch(question.id, edit);
    expect(res.status, res.text).toBe(400);
    expect(res.body.error.message).toContain("referenceCheck");
    expect(await listRevisions(db, alice.id, question.id)).toHaveLength(1);
  });

  it("is never reused for new code, even when the client sends the old one back", async () => {
    const { question } = await ownQuestion("write_code");
    const old = (await reopened(question.id)).referenceCheck;
    expect(old).toMatchObject({ checkedAt: expect.any(String) });
    const res = await patch(question.id, { solution, referenceCheck: old });
    expect(res.status, res.text).toBe(400);
  });

  it("is stamped anew for new code with a new check", async () => {
    const { question } = await ownQuestion("write_code");
    const before = (await exercise(question.id)).referenceChecked!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    const res = await patch(question.id, { solution, referenceCheck: check(["t1"]) });
    expect(res.status, res.text).toBe(200);
    expect((await exercise(question.id)).referenceChecked!.at).not.toBe(before.at);
  });

  it("is kept when neither the solution, the tests nor the language change", async () => {
    const { question } = await ownQuestion("write_code");
    const before = (await exercise(question.id)).referenceChecked;
    const { solution: same, tests: sameTests } = await reopened(question.id);
    const res = await patch(question.id, {
      prompt: "Reworded",
      starterCode: "def f():\n    pass",
      solution: `${same as string}\n`,
      tests: sameTests,
    });
    expect(res.status, res.text).toBe(200);
    expect((await exercise(question.id)).referenceChecked).toEqual(before);
  });

  it("is dropped, not carried over, when the new language cannot be run", async () => {
    const { question } = await ownQuestion("write_code");
    const res = await patch(question.id, { language: "java" });
    expect(res.status, res.text).toBe(200);
    expect((await exercise(question.id)).referenceChecked).toBeNull();
  });
});

describe("answers given before an edit", () => {
  it("stay untouched and keep pointing at the revision they answered", async () => {
    const { setId, question } = await ownQuestion("parsons");
    const started = await call(sessionsPost, "/api/sessions", alice, {
      body: { questionSetId: setId },
    });
    expect(started.status, started.text).toBe(201);
    const sessionId = started.body.session.id as string;
    const answered = await call(answerPost, "/api/x", alice, {
      body: {
        questionId: question.id,
        response: { kind: "order", lineIds: ["a1", "a2"], indents: [0, 0] },
        idempotencyKey: randomUUID(),
      },
      params: { sessionId },
    });
    expect(answered.body.result.outcome).toBe("correct");
    const before = await db.select().from(attempts).where(eq(attempts.sessionId, sessionId));
    const [revision] = await db
      .select()
      .from(questionRevisions)
      .where(eq(questionRevisions.id, question.revisionId));

    expect((await patch(question.id, CASES.parsons.edit)).status).toBe(200);

    expect(await db.select().from(attempts).where(eq(attempts.sessionId, sessionId))).toEqual(
      before,
    );
    expect(before[0]!.questionRevisionId).toBe(question.revisionId);
    expect(
      await db
        .select()
        .from(questionRevisions)
        .where(eq(questionRevisions.id, question.revisionId)),
    ).toEqual([revision]);
  });
});
