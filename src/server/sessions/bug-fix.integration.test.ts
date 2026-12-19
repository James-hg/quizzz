import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { questionContentSchema } from "@/lib/schemas";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

/** WP-C5: find-and-fix-the-bug questions through the real API. */

const db = getDb();
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const BUGGY = "total = 0\nfor n in range(1, 3):\n    total += n\nprint(total)";
const FIXED = "total = 0\nfor n in range(1, 4):\n    total += n\nprint(total)";

async function bugFixSet(content: Record<string, unknown> = {}) {
  const course = await createCourse(db, alice.id, {
    title: `CS ${randomUUID()}`,
    subject: "Intro",
    language: "python",
  });
  const set = await createQuestionSet(db, alice.id, course.id, "Bugs");
  const parsed = questionContentSchema.parse({
    type: "bug_fix",
    prompt: "This should add up 1 to 3. Find and fix the bug.",
    codeSnippet: BUGGY,
    bugLines: [2],
    fixes: [FIXED],
    ...content,
  });
  const question = await createQuestion(db, alice.id, set.id, parsed, true);
  return { set, question };
}

const start = (questionSetId: string, as: TestUser = alice) =>
  call(sessionsPost, "/api/x", as, { body: { questionSetId } });
const answer = (
  sessionId: string,
  questionId: string,
  response: { selectedLines?: number[]; code: string },
) =>
  call(answerPost, "/api/x", alice, {
    body: {
      questionId,
      pass: 1,
      response: { kind: "code_fix", ...response },
      idempotencyKey: `bugfix-${randomUUID()}`,
    },
    params: { sessionId },
  });

async function answered(response: { selectedLines?: number[]; code: string }, content = {}) {
  const { set, question } = await bugFixSet(content);
  const { body } = await start(set.id);
  return answer(body.session.id, question.id, response);
}

describe("find the bug in practice", () => {
  it("shows the buggy code but no wrong line or fix before answering", async () => {
    const { set } = await bugFixSet();
    const res = await start(set.id);
    expect(res.status).toBe(201);
    const current = res.body.session.current;
    expect(current).toMatchObject({
      type: "bug_fix",
      codeSnippet: BUGGY,
      bugFix: { askForLine: true },
    });
    expect(res.text).not.toContain("range(1, 4)");
    expect(res.text).not.toMatch(/bugLines|fixes|answerKey|correctAnswer/);
  });

  it("grades the right line and an accepted fix correct, spacing aside, then reveals the fix", async () => {
    const res = await answered({
      selectedLines: [2],
      code: "total = 0\nfor n in range(1,  4):   \n    total += n\n\nprint(total)\n",
    });
    expect(res.status).toBe(201);
    expect(res.body.result).toMatchObject({
      outcome: "correct",
      correctAnswer: { kind: "code_fix", bugLines: [2], fixes: [FIXED] },
    });
  });

  it("grades a wrong line as wrong, even with a good fix", async () => {
    const res = await answered({ selectedLines: [3], code: FIXED });
    expect(res.body.result.outcome).toBe("incorrect");
  });

  it("grades the code handed back unchanged as wrong", async () => {
    const res = await answered({ selectedLines: [2], code: BUGGY });
    expect(res.body.result.outcome).toBe("incorrect");
  });

  it("marks a different fix uncertain for the owner to judge, never wrong", async () => {
    const res = await answered({
      selectedLines: [2],
      code: "total = 0\nfor n in range(4):\n    total += n\nprint(total)",
    });
    expect(res.body.result.outcome).toBe("uncertain");
  });

  it("counts Python indentation unless the question says otherwise", async () => {
    const flat = "total = 0\nfor n in range(1, 4):\ntotal += n\nprint(total)";
    expect((await answered({ selectedLines: [2], code: flat })).body.result.outcome).toBe(
      "uncertain",
    );
    const ignoring = await answered(
      { selectedLines: [2], code: flat },
      { ignoreIndentation: true },
    );
    expect(ignoring.body.result.outcome).toBe("correct");
  });

  it("needs a picked line when the question asks for one, and a line that exists", async () => {
    const none = await answered({ code: FIXED });
    expect(none.status).toBe(400);
    expect(none.body.error.code).toBe("invalid_response");
    const outside = await answered({ selectedLines: [9], code: FIXED });
    expect(outside.status).toBe(400);
  });

  it("grades the fix alone when the question does not ask for the line", async () => {
    const res = await answered({ code: FIXED }, { askForLine: false });
    expect(res.body.result.outcome).toBe("correct");
  });

  it("is private to its owner", async () => {
    const { set } = await bugFixSet();
    expect((await start(set.id, bob)).status).toBe(404);
  });
});
