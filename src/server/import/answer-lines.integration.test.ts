// @vitest-environment node
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-answers-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as uploadPost } from "@/app/api/courses/[courseId]/imports/route";
import { PATCH as itemPatch } from "@/app/api/imports/[importId]/items/[itemId]/route";
import { POST as publishPost } from "@/app/api/imports/[importId]/publish/route";
import { createCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { questionRevisions, questions } from "@/server/db/schema";
import { authRequest } from "@/test/auth-helpers";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let courseId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  courseId = (await createCourse(db, alice.id, { title: "Answers", subject: "CS" })).id;
});

afterAll(async () => {
  await deleteUsers(db, [alice.id]);
  await rm(storageDir, { recursive: true, force: true });
});

async function send(
  handler: unknown,
  method: string,
  body: unknown,
  params: Record<string, string>,
) {
  const response = await (
    handler as (r: Request, c: { params: Promise<never> }) => Promise<Response>
  )(authRequest("/x", { method, body, cookie: alice.cookie }), {
    params: Promise.resolve(params as never),
  });
  return { status: response.status, body: await response.json() };
}

describe("importing a quiz with answer lines", () => {
  it("publishes the answers and the explanation the document gave", async () => {
    const form = new FormData();
    const bytes = await readFile("fixtures/answer-lines/answer-lines.docx");
    form.set("file", new File([bytes], "answer-lines.docx"));
    const uploaded = await uploadPost(
      new Request("http://localhost:3000/x", {
        method: "POST",
        headers: { cookie: alice.cookie, origin: "http://localhost:3000" },
        body: form,
      }),
      { params: Promise.resolve({ courseId }) },
    );
    expect(uploaded.status).toBe(201);
    const draft = (await uploaded.json()).import;
    for (const item of draft.items) {
      const accepted = await send(
        itemPatch,
        "PATCH",
        { decision: "accepted" },
        { importId: draft.id, itemId: item.id },
      );
      expect(accepted.status).toBe(200);
    }
    const published = await send(
      publishPost,
      "POST",
      { title: "Answer lines" },
      { importId: draft.id },
    );
    expect(published.body).toMatchObject({ published: 4, unresolved: 0 });

    const saved = await db
      .select({ prompt: questionRevisions.prompt, explanation: questionRevisions.explanation })
      .from(questions)
      .innerJoin(questionRevisions, eq(questionRevisions.id, questions.currentRevisionId))
      .where(eq(questions.questionSetId, published.body.questionSetId));
    expect(saved.find((q) => q.prompt.startsWith("What does len"))!.explanation).toBe(
      "An empty list has no items.",
    );
  });
});
