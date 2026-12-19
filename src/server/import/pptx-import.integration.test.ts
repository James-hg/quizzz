import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-pptx-import-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as uploadPost } from "@/app/api/courses/[courseId]/imports/route";
import { createCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { importDrafts, sourceSegments } from "@/server/db/schema";
import { locationOf } from "@/server/retrieval/segments";
import { buildPptx } from "@/test/pptx";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";

const db = getDb();
let alice: TestUser;
let courseId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
});
beforeEach(async () => {
  courseId = (await createCourse(db, alice.id, { title: `C ${Math.random()}`, subject: "CS" })).id;
});
afterAll(async () => {
  await deleteUsers(db, [alice.id]);
  await rm(storageDir, { recursive: true, force: true });
});

async function upload(name: string, content: Uint8Array<ArrayBuffer>) {
  const form = new FormData();
  form.set("file", new File([content], name));
  const response = await uploadPost(
    new Request("http://localhost:3000/x", {
      method: "POST",
      headers: { cookie: alice.cookie, origin: "http://localhost:3000" },
      body: form,
    }),
    { params: Promise.resolve({ courseId }) },
  );
  return { status: response.status, body: await response.json() };
}

const promptsOf = (body: { import: { items: { payload: { prompt: string } }[] } }) =>
  body.import.items.map((i) => i.payload.prompt);

describe("PPTX import", () => {
  const QUIZ = buildPptx([
    {
      shapes: [
        { title: "Quiz" },
        { text: "1. What does len([]) return?" },
        { text: "a) 1" },
        { text: "b) 0", bold: true },
      ],
      notes: "Do not read the answer aloud.",
    },
    {
      shapes: [
        { text: "2. Which keyword starts a loop?" },
        { text: "a) for", bold: true },
        { text: "b) def" },
      ],
    },
  ]);

  it("imports quiz slides with slide citations, and keeps notes out of the options", async () => {
    const { status, body } = await upload("quiz.pptx", QUIZ as Uint8Array<ArrayBuffer>);
    expect(status).toBe(201);
    expect(promptsOf(body)).toEqual(["What does len([]) return?", "Which keyword starts a loop?"]);
    expect(
      body.import.items.map(
        (i: { payload: { options: { text: string }[]; correctOptionIds: string[] } }) => [
          i.payload.options.map((o) => o.text),
          i.payload.correctOptionIds,
        ],
      ),
    ).toEqual([
      [["1", "0"], ["b"]],
      [["for", "def"], ["a"]],
    ]);

    const [draft] = await db.select().from(importDrafts).where(eq(importDrafts.id, body.import.id));
    const segments = await db
      .select()
      .from(sourceSegments)
      .where(eq(sourceSegments.sourceDocumentId, draft!.sourceDocumentId))
      .orderBy(asc(sourceSegments.ordinal));
    expect(segments.map((s) => locationOf(s.anchor as never))).toEqual([
      "slide 1",
      "slide 1",
      "slide 1",
      "slide 1",
      "slide 1",
      "slide 2",
      "slide 2",
      "slide 2",
    ]);
    expect(segments[4]!.text).toBe("Speaker notes: Do not read the answer aloud.");
  });

  it("keeps a slide's picture with its question", async () => {
    const deck = buildPptx([
      {
        shapes: [
          { text: "1. Which list does this show?" },
          { image: true, alt: "A list of three numbers" },
          { text: "a) [1, 2, 3]", bold: true },
          { text: "b) (1, 2, 3)" },
        ],
      },
    ]);
    const { status, body } = await upload("pic.pptx", deck as Uint8Array<ArrayBuffer>);
    expect(status).toBe(201);
    expect(body.import.items).toHaveLength(1);
    expect(body.import.items[0].payload.image).toMatchObject({ alt: "A list of three numbers" });
    expect(body.import.warnings.map((w: { code: string }) => w.code)).not.toContain(
      "image_dependency",
    );
  });

  it("refuses a ZIP that is not a presentation", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const { status, body } = await upload(
      "x.pptx",
      zipSync({ "a.txt": strToU8("hi") }) as Uint8Array<ArrayBuffer>,
    );
    expect(status).toBe(422);
    expect(body.error.code).toBe("corrupt");
  });
});
