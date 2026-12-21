import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCourse } from "@/server/content/courses";
import { createQuestionSet } from "@/server/content/question-sets";
import { createDb } from "@/server/db";
import { addRevision } from "@/server/db/repositories/questions";
import { questions } from "@/server/db/schema";
import { deleteUsers, signUpUser } from "@/test/users";
import { uncheckedWriteCode } from "./checks";

process.env.AUTH_RATE_LIMIT_MAX = "1000";

const { db, client } = createDb(process.env.TEST_DATABASE_URL!);
let userId: string;
let setId: string;

beforeAll(async () => {
  userId = (await signUpUser(db)).id;
  const course = await createCourse(db, userId, { title: "C", subject: "S" });
  setId = (await createQuestionSet(db, userId, course.id, "S")).id;
});
afterAll(async () => {
  if (userId) await deleteUsers(db, [userId]);
  await client.end();
});

let position = 0;

/** Stored directly, as no route of the app would accept an unchecked one. */
async function writeCode(language: string, checked: boolean) {
  const [question] = await db
    .insert(questions)
    .values({ questionSetId: setId, position: position++ })
    .returning();
  await addRevision(db, question!.id, {
    type: "write_code",
    origin: "original",
    evidenceStatus: "human_reviewed",
    createdBy: userId,
    prompt: "p",
    answerKey: { kind: "reference", solution: "x = 1" },
    exercise: {
      language,
      starterCode: "",
      tests: [],
      referenceChecked: checked ? { at: "2026-12-01T00:00:00Z", runnerVersion: "1" } : null,
    },
    options: [],
  } as never);
  return question!.id;
}

describe("uncheckedWriteCode", () => {
  it("lists only practisable exercises in a runnable language that were never checked", async () => {
    const bad = await writeCode("python", false);
    const good = await writeCode("javascript", true);
    const cannotRun = await writeCode("java", false);
    const excluded = await writeCode("python", false);
    await db.update(questions).set({ status: "excluded" }).where(eq(questions.id, excluded));

    const found = (await uncheckedWriteCode(db)).map((r) => r.questionId);
    expect(found).toContain(bad);
    for (const id of [good, cannotRun, excluded]) expect(found).not.toContain(id);
  });
});
