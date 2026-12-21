import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import {
  DELETE as templateDelete,
  GET as templateGet,
  PUT as templatePut,
} from "@/app/api/questions/[questionId]/template/route";
import { POST as variantsPost } from "@/app/api/questions/[questionId]/variants/route";
import { createConcept, setQuestionConcepts } from "@/server/concepts/service";
import { getReviewQueue } from "@/server/content-checks/review";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import {
  generatedVariants,
  questionConcepts,
  questionRevisions,
  questions,
} from "@/server/db/schema";
import { prepareRewrite } from "@/server/ai/rewrite";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;
let parentId: string;
let topicId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "CS", subject: "CS", language: "python" }))
    .id;
  const setId = (await createQuestionSet(db, alice.id, courseId, "Week 1")).id;
  parentId = (
    await createQuestion(
      db,
      alice.id,
      setId,
      {
        type: "short_answer",
        prompt: "What does print(9 // 2) show?",
        accepted: ["4"],
        caseSensitive: false,
      },
      true,
    )
  ).id;
  topicId = (
    await createConcept(db, alice.id, courseId, {
      name: "Integer division",
      description: "",
      methodTags: [],
    })
  ).id;
  await setQuestionConcepts(db, alice.id, parentId, [{ conceptId: topicId, role: "primary" }]);
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const spec = {
  prompt: "What does print({a} // {b}) show?",
  parameters: [
    { name: "a", min: 10, max: 60 },
    { name: "b", min: 2, max: 7 },
  ],
  answer: "a // b",
  distractors: [] as string[],
};

const put = (body: unknown, as: TestUser | null = alice, id = parentId) =>
  call(templatePut, "/x", as, { method: "PUT", body, params: { questionId: id } });
const make = (count: number, as: TestUser = alice) =>
  call(variantsPost, "/x", as, {
    method: "POST",
    body: { count },
    params: { questionId: parentId },
  });
const read = (as: TestUser = alice) =>
  call(templateGet, "/x", as, { params: { questionId: parentId } });

describe("question templates", () => {
  it("refuses a template that cannot make a valid question", async () => {
    const res = await put({ ...spec, answer: "a // (b - b)" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("bad_template");
    expect((await put({ ...spec, answer: "open(a)" })).status).toBe(400);
    expect((await make(1)).status).toBe(404);
  });

  it("makes variants with computed answers that wait for review", async () => {
    const saved = await put(spec);
    expect(saved.status).toBe(200);
    expect(saved.body.example.prompt).toMatch(/^What does print\(\d+ \/\/ \d\) show\?$/);

    const made = await make(5);
    expect(made.status).toBe(201);
    expect(made.body).toEqual({ created: 5, withheld: null });

    const rows = await db
      .select({
        params: generatedVariants.params,
        status: questions.status,
        revision: questionRevisions,
        questionId: questions.id,
      })
      .from(generatedVariants)
      .innerJoin(questions, eq(generatedVariants.questionId, questions.id))
      .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
      .where(eq(generatedVariants.parentQuestionId, parentId));
    expect(rows).toHaveLength(5);
    for (const row of rows) {
      const { a, b } = row.params as { a: number; b: number };
      expect(row.status).toBe("excluded");
      expect(row.revision).toMatchObject({
        origin: "template_variant",
        evidenceStatus: "needs_review",
        prompt: `What does print(${a} // ${b}) show?`,
      });
      expect(JSON.stringify(row.revision.answerKey)).toContain(`"${Math.floor(a / b)}"`);
      const links = await db
        .select()
        .from(questionConcepts)
        .where(eq(questionConcepts.questionId, row.questionId));
      expect(links.map((l) => l.conceptId)).toEqual([topicId]);
    }
    expect(new Set(rows.map((r) => JSON.stringify(r.params))).size).toBe(5);
    // They are in the owner's review queue, not in practice.
    const queue = await getReviewQueue(db, alice.id, courseId);
    expect(queue.questions.length).toBeGreaterThanOrEqual(5);
    expect((await read()).body.variants).toHaveLength(5);
  });

  it("builds multiple choice from distinct wrong-answer rules", async () => {
    await put({ ...spec, distractors: ["a / b", "a % b", "a // b + 1"] });
    expect((await make(1)).body.created).toBe(1);
    const { variants } = (await read()).body;
    const last = variants.at(-1);
    const [row] = await db
      .select({ revision: questionRevisions })
      .from(questions)
      .innerJoin(questionRevisions, eq(questions.currentRevisionId, questionRevisions.id))
      .where(eq(questions.id, last.questionId));
    expect(row!.revision.type).toBe("mcq_single");
  });

  it("says why it stops when the values run out", async () => {
    await put({
      ...spec,
      parameters: [
        { name: "a", choices: [101, 103] },
        { name: "b", choices: [2, 4] },
      ],
    });
    const res = await make(10);
    expect(res.body.created).toBe(4);
    expect(res.body.withheld).toMatch(/already been used/);
  });

  it("replaces the model's number variation for this question", async () => {
    await expect(prepareRewrite(db, alice.id, parentId, "vary_numbers")).rejects.toMatchObject({
      code: "use_template",
    });
    await expect(prepareRewrite(db, alice.id, parentId, "rephrase")).resolves.toBeDefined();
  });

  it("is private to the owner", async () => {
    expect((await put(spec, bob)).status).toBe(404);
    expect((await read(bob)).status).toBe(404);
    expect((await make(1, bob)).status).toBe(404);
    const del = (as: TestUser | null) =>
      call(templateDelete, "/x", as, { method: "DELETE", params: { questionId: parentId } });
    expect((await del(bob)).status).toBe(404);
    expect((await del(null)).status).toBe(401);
    expect((await del(alice)).status).toBe(204);
    expect((await read()).body.template).toBeNull();
  });
});
