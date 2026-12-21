import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

import {
  GET as solutionsGet,
  POST as solutionsPost,
} from "@/app/api/questions/[questionId]/solutions/route";
import {
  DELETE as solutionDelete,
  PUT as solutionPut,
} from "@/app/api/solutions/[solutionId]/route";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createQuestion, updateQuestion } from "@/server/content/questions";
import { getDb } from "@/server/db";
import { workedSolutions } from "@/server/db/schema";
import { call } from "@/test/api";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { usableSolutions } from "./service";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let questionId: string;

const BODY = {
  methodLabel: "Loop",
  steps: [
    { instruction: "Start the total", code: "total = 0" },
    { instruction: "Go through the items", code: "for x in items:" },
    { instruction: "Add each one", code: "    total += x", alternatives: ["total = total + x"] },
  ],
};

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
  const course = await createCourse(db, alice.id, {
    title: "CS",
    subject: "CS",
    language: "python",
  });
  const set = await createQuestionSet(db, alice.id, course.id, "Week 1");
  questionId = (
    await createQuestion(
      db,
      alice.id,
      set.id,
      { type: "short_answer", prompt: "Add up a list", accepted: ["sum"], caseSensitive: false },
      true,
    )
  ).id;
});

afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
});

const list = (as: TestUser | null = alice) =>
  call(solutionsGet, "/x", as, { params: { questionId } });
const create = (body: unknown, as: TestUser = alice) =>
  call(solutionsPost, "/x", as, { method: "POST", body, params: { questionId } });
const save = (solutionId: string, body: unknown, as: TestUser = alice) =>
  call(solutionPut, "/x", as, { method: "PUT", body, params: { solutionId } });
const remove = (solutionId: string, as: TestUser = alice) =>
  call(solutionDelete, "/x", as, { method: "DELETE", params: { solutionId } });

describe("worked solution editor", () => {
  it("saves steps in order with dependencies, and keeps old versions when edited", async () => {
    const made = await create(BODY);
    expect(made.status).toBe(201);
    const first = made.body.solution;
    expect(first).toMatchObject({ version: 1, status: "human_reviewed", origin: "manual" });
    expect(first.steps.map((s: { dependsOn: number[] }) => s.dependsOn)).toEqual([[], [0], [0, 1]]);
    // Indentation of a step is kept.
    expect(first.steps[2].code).toBe("    total += x");

    const edited = await save(first.id, { ...BODY, methodLabel: "For loop" });
    expect(edited.status).toBe(200);
    expect(edited.body.solution.version).toBe(2);
    const listed = await list();
    expect(listed.body.solutions.map((s: { methodLabel: string }) => s.methodLabel)).toEqual([
      "For loop",
    ]);
    const [old] = await db.select().from(workedSolutions).where(eq(workedSolutions.id, first.id));
    expect(old!.status).toBe("superseded");
    expect((await save(first.id, BODY)).status).toBe(404);

    expect((await remove(edited.body.solution.id)).status).toBe(204);
    expect((await list()).body.solutions).toEqual([]);
  });

  it("refuses too few steps, empty code and a dependency on a later step", async () => {
    expect((await create({ ...BODY, steps: BODY.steps.slice(0, 1) })).status).toBe(400);
    expect(
      (await create({ ...BODY, steps: [{ instruction: "x", code: "  " }, BODY.steps[0]] })).status,
    ).toBe(400);
    expect(
      (
        await create({
          ...BODY,
          steps: [{ ...BODY.steps[0], dependsOn: [1] }, BODY.steps[1]],
        })
      ).status,
    ).toBe(400);
  });

  it("answers 404 to another user and 401 when signed out", async () => {
    const made = await create(BODY);
    const id = made.body.solution.id as string;
    expect((await list(bob)).status).toBe(404);
    expect((await create(BODY, bob)).status).toBe(404);
    expect((await save(id, BODY, bob)).status).toBe(404);
    expect((await remove(id, bob)).status).toBe(404);
    expect((await list(null)).status).toBe(401);
  });

  it("refuses a source passage that is not the owner's", async () => {
    const res = await create({
      ...BODY,
      steps: [
        { ...BODY.steps[0], sourceSegmentIds: ["00000000-0000-4000-8000-000000000000"] },
        BODY.steps[1],
      ],
    });
    expect(res.status).toBe(404);
  });

  it("stops using a solution once the question has changed", async () => {
    await create(BODY);
    expect((await usableSolutions(db, [questionId])).length).toBeGreaterThan(0);
    await updateQuestion(db, alice.id, questionId, { prompt: "Add up a list of numbers" });
    expect(await usableSolutions(db, [questionId])).toEqual([]);
    const listed = await list();
    expect(listed.body.solutions.every((s: { current: boolean }) => !s.current)).toBe(true);
  });
});
