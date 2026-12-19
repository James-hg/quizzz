import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { POST as answerPost } from "@/app/api/sessions/[sessionId]/answers/route";
import { GET as sessionGet } from "@/app/api/sessions/[sessionId]/route";
import { POST as sessionsPost } from "@/app/api/sessions/route";
import { questionContentSchema } from "@/lib/schemas";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

/** WP-C3: Parsons problems through the real API. */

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

const SOLUTION = ["k7", "a2", "c3"];

async function parsonsSet(content: Record<string, unknown> = {}) {
  const course = await createCourse(db, alice.id, {
    title: `CS ${randomUUID()}`,
    subject: "Intro",
    language: "python",
  });
  const set = await createQuestionSet(db, alice.id, course.id, "Parsons");
  // Parsed the way the API route parses it, so defaults apply.
  const parsed = questionContentSchema.parse({
    type: "parsons",
    prompt: "Print 0, 1, 2 and then done.",
    lines: [
      { id: "k7", text: "for i in range(3):", indent: 0 },
      { id: "a2", text: "print(i)", indent: 1 },
      { id: "c3", text: 'print("done")', indent: 0 },
    ],
    distractors: [{ id: "q9", text: "print(i + 1)" }],
    ...content,
  });
  const question = await createQuestion(db, alice.id, set.id, parsed, true);
  return { set, question };
}

const start = (questionSetId: string, as: TestUser = alice) =>
  call(sessionsPost, "/api/x", as, { body: { questionSetId } });
const view = (sessionId: string, as: TestUser = alice) =>
  call(sessionGet, "/api/x", as, { params: { sessionId } });
const answer = (sessionId: string, questionId: string, lineIds: string[], indents: number[]) =>
  call(answerPost, "/api/x", alice, {
    body: {
      questionId,
      pass: 1,
      response: { kind: "order", lineIds, indents },
      idempotencyKey: `parsons-${randomUUID()}`,
    },
    params: { sessionId },
  });

describe("Parsons in practice", () => {
  it("shows every line shuffled, with no order, indents or distractor marks before answering", async () => {
    const { set } = await parsonsSet();
    const res = await start(set.id);
    expect(res.status).toBe(201);
    const current = res.body.session.current;
    expect(current.type).toBe("parsons");
    const ids = current.parsons.lines.map((l: { id: string }) => l.id);
    expect([...ids].sort()).toEqual(["a2", "c3", "k7", "q9"]);
    expect(ids.filter((id: string) => SOLUTION.includes(id))).not.toEqual(SOLUTION);
    expect(res.text).not.toMatch(/"indents?"|distractor|lineIds|answerKey|correctAnswer/);
  });

  it("keeps the same shuffle when the session is loaded again", async () => {
    const { set } = await parsonsSet();
    const started = await start(set.id);
    const again = await view(started.body.session.id);
    expect(again.body.session.current.parsons.lines).toEqual(
      started.body.session.current.parsons.lines,
    );
  });

  it("grades the right order correct, then reveals it", async () => {
    const { set, question } = await parsonsSet();
    const { body } = await start(set.id);
    const res = await answer(body.session.id, question.id, SOLUTION, [0, 1, 0]);
    expect(res.status).toBe(201);
    expect(res.body.result).toMatchObject({
      outcome: "correct",
      correctAnswer: { kind: "order", lineIds: SOLUTION, indents: [0, 1, 0] },
    });
  });

  it("grades a distractor or a wrong indent as wrong", async () => {
    const { set, question } = await parsonsSet();
    const { body } = await start(set.id);
    const res = await answer(body.session.id, question.id, ["k7", "q9", "c3"], [0, 1, 0]);
    expect(res.body.result.outcome).toBe("incorrect");

    const other = await parsonsSet();
    const second = await start(other.set.id);
    const indent = await answer(second.body.session.id, other.question.id, SOLUTION, [0, 0, 0]);
    expect(indent.body.result.outcome).toBe("incorrect");
  });

  it("accepts a listed alternative order", async () => {
    const { set, question } = await parsonsSet({
      lines: [
        { id: "p1", text: 'print("a")', indent: 0 },
        { id: "p2", text: 'print("b")', indent: 0 },
      ],
      distractors: [],
      alternatives: [{ lineIds: ["p2", "p1"] }],
    });
    const { body } = await start(set.id);
    const res = await answer(body.session.id, question.id, ["p2", "p1"], [0, 0]);
    expect(res.body.result.outcome).toBe("correct");
  });

  it("refuses lines that are not part of the question", async () => {
    const { set, question } = await parsonsSet();
    const { body } = await start(set.id);
    const res = await answer(body.session.id, question.id, ["k7", "zz"], [0, 1]);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_response");
  });

  it("is private to its owner", async () => {
    const { set } = await parsonsSet();
    expect((await start(set.id, bob)).status).toBe(404);
  });
});
