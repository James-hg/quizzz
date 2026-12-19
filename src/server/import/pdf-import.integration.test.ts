import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-pdf-import-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { POST as uploadPost } from "@/app/api/courses/[courseId]/imports/route";
import { GET as formatsGet } from "@/app/api/import/formats/route";
import { POST as publishPost } from "@/app/api/imports/[importId]/publish/route";
import { PATCH as itemPatch } from "@/app/api/imports/[importId]/items/[itemId]/route";
import { createCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { importDrafts, sourceSegments } from "@/server/db/schema";
import { locationOf } from "@/server/retrieval/segments";
import { call } from "@/test/api";
import { authRequest } from "@/test/auth-helpers";
import { buildPdf, column } from "@/test/pdf";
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

const bytes = (pages: Parameters<typeof buildPdf>[0]) => new Uint8Array(buildPdf(pages));

const QUIZ = [
  {
    texts: column([
      "1. Which keyword starts a loop over items?",
      "a) for",
      "b) def",
      "2. What does len([]) return?",
      { text: "a) 0", bold: true },
      "b) 1",
    ]),
  },
  {
    texts: column([
      "3. Which method adds to the end of a list?",
      "a) insert",
      { text: "b) append", bold: true },
    ]),
  },
];
// Question 1's right answer is bold in the PDF; make it so for the first question as well.
QUIZ[0]!.texts[1] = { ...QUIZ[0]!.texts[1]!, bold: true };

describe("PDF import", () => {
  it("imports a quiz end to end with page citations", async () => {
    const { status, body } = await upload("week2.pdf", bytes(QUIZ));
    expect(status).toBe(201);
    const items = body.import.items.map(
      (i: {
        payload: { prompt: string; options: { text: string }[]; correctOptionIds: string[] };
      }) => ({
        prompt: i.payload.prompt,
        options: i.payload.options.map((o) => o.text),
        correct: i.payload.correctOptionIds,
      }),
    );
    expect(items).toEqual([
      {
        prompt: "Which keyword starts a loop over items?",
        options: ["for", "def"],
        correct: ["a"],
      },
      { prompt: "What does len([]) return?", options: ["0", "1"], correct: ["a"] },
      {
        prompt: "Which method adds to the end of a list?",
        options: ["insert", "append"],
        correct: ["b"],
      },
    ]);

    const [draft] = await db.select().from(importDrafts).where(eq(importDrafts.id, body.import.id));
    const segments = await db
      .select()
      .from(sourceSegments)
      .where(eq(sourceSegments.sourceDocumentId, draft!.sourceDocumentId))
      .orderBy(asc(sourceSegments.ordinal));
    expect(segments).toHaveLength(9);
    expect(segments.map((s) => locationOf(s.anchor as never))).toEqual([
      ...Array<string>(6).fill("page 1"),
      ...Array<string>(3).fill("page 2"),
    ]);

    // Accept them all and publish.
    for (const item of body.import.items) {
      const res = await call(itemPatch, "/x", alice, {
        method: "PATCH",
        body: { decision: "accepted" },
        params: { importId: body.import.id, itemId: item.id },
      });
      expect(res.status).toBe(200);
    }
    const published = await call(publishPost, "/x", alice, {
      method: "POST",
      body: { title: "PDF quiz" },
      params: { importId: body.import.id },
    });
    expect(published.status).toBe(201);
    expect(published.body).toMatchObject({ published: 3 });
  });

  it("warns about an image-only page instead of staying silent", async () => {
    const { status, body } = await upload("scan.pdf", bytes([{ image: true }]));
    expect(status).toBe(201);
    expect(body.import.items).toEqual([]);
    const codes = body.import.warnings.map((w: { code: string }) => w.code);
    expect(codes).toContain("no_text_page");
    expect(codes).toContain("no_text_found");
    const warning = body.import.warnings.find((w: { code: string }) => w.code === "no_text_page");
    expect(warning.message).toMatch(/OCR/);
    expect(warning.anchor).toMatchObject({ type: "pdf_page", page: 1 });
  });

  it("rejects a file that is not a PDF despite its name, and a damaged PDF", async () => {
    const notPdf = await upload("fake.pdf", new TextEncoder().encode("just some text") as never);
    expect(notPdf.status).toBe(422);
    const damaged = await upload("bad.pdf", new Uint8Array(buildPdf(QUIZ).subarray(0, 60)));
    expect(damaged.status).toBe(422);
    expect(damaged.body.error.code).toBe("corrupt");
  });

  it("lists pdf among the importable formats", async () => {
    const response = await formatsGet(authRequest("/x", { cookie: alice.cookie }));
    const extensions = (await response.json()).formats.map(
      (f: { extension: string }) => f.extension,
    );
    expect(extensions).toContain("pdf");
  });
});
