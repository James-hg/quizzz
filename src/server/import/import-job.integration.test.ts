import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { count, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "quizzz-import-job-"));
process.env.STORAGE_DIR = storageDir;
process.env.AUTH_RATE_LIMIT_MAX = "1000";
// Anything over 300 bytes is read by a content job.
process.env.IMPORT_SYNC_MAX_BYTES = "300";

import { POST as uploadPost } from "@/app/api/courses/[courseId]/imports/route";
import { GET as importGet } from "@/app/api/imports/[importId]/route";
import { POST as advancePost } from "@/app/api/jobs/[jobId]/advance/route";
import { POST as retryPost } from "@/app/api/imports/[importId]/retry/route";
import { POST as cancelPost } from "@/app/api/jobs/[jobId]/cancel/route";
import { GET as jobGet } from "@/app/api/jobs/[jobId]/route";
import { createCourse } from "@/server/content/courses";
import { getDb } from "@/server/db";
import { contentJobs, importDraftItems, sourceSegments } from "@/server/db/schema";
import { claimJob, runClaimedStep, runWorker } from "@/server/jobs/runner";
import { ensureJobHandlersRegistered } from "@/server/jobs/setup";
import { call } from "@/test/api";
import { buildPdf, column } from "@/test/pdf";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import { SEGMENTS_PER_STEP } from "./job";

const db = getDb();
let alice: TestUser;
let bob: TestUser;
let courseId: string;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});
beforeEach(async () => {
  courseId = (await createCourse(db, alice.id, { title: `C ${Math.random()}`, subject: "CS" })).id;
});
afterAll(async () => {
  await deleteUsers(db, [alice.id, bob.id]);
  await rm(storageDir, { recursive: true, force: true });
});

async function upload(name: string, content: string | Uint8Array<ArrayBuffer>, kind?: string) {
  const form = new FormData();
  form.set("file", new File([content], name));
  if (kind) form.set("kind", kind);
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

const QUIZ = [
  "# Week 3",
  "",
  "1. What does len([]) return?",
  "   - 1",
  "   - **0**",
  "2. Which keyword defines a function?",
  "   - **def**",
  "   - func",
  "",
].join("\n");
const PARAGRAPHS = Math.round(SEGMENTS_PER_STEP * 1.5);
/** A long Markdown file: the quiz, then enough notes to take two passage-saving steps. */
const LONG = QUIZ + Array.from({ length: PARAGRAPHS }, (_, i) => `\nNote ${i}.\n`).join("");
// The quiz is 7 blocks: a heading, two question stems and four options.
const BLOCKS = 7 + PARAGRAPHS;

const advance = (jobId: string, as: TestUser = alice) =>
  call(advancePost, "/x", as, { method: "POST", params: { jobId } });

async function segmentCount(importId: string) {
  const view = await call(importGet, "/x", alice, { params: { importId } });
  const [row] = await db
    .select({ n: count() })
    .from(sourceSegments)
    .innerJoin(
      sql`import_drafts`,
      sql`import_drafts.source_document_id = ${sourceSegments.sourceDocumentId}`,
    )
    .where(sql`import_drafts.id = ${importId}`);
  return { n: row!.n, view: view.body.import };
}

describe("large imports", () => {
  it("keeps a small file in the upload request", async () => {
    const { status, body } = await upload("small.md", "# Hi\n\nShort.\n");
    expect(status).toBe(201);
    expect(body.import).toMatchObject({ status: "extracted", job: null });
  });

  it("reads a large file in steps driven only by advance calls", async () => {
    const { status, body } = await upload("week3.md", LONG);
    expect(status).toBe(202);
    expect(body.import).toMatchObject({ status: "processing", items: [] });
    const job = body.import.job;
    expect(job).toMatchObject({ status: "queued", progress: 0 });
    expect(job).not.toHaveProperty("cursor");

    const labels: string[] = [];
    for (let i = 0; i < 10; i++) {
      const res = await advance(job.id);
      expect(res.status).toBe(200);
      labels.push(res.body.job.stepLabel);
      if (res.body.job.status === "succeeded") break;
    }
    // Extract, two passage batches, then the draft.
    expect(labels).toEqual([
      "Saving passages",
      `Saving passages (${SEGMENTS_PER_STEP} of ${BLOCKS})`,
      "Finding questions",
      "Done",
    ]);

    const { n, view } = await segmentCount(body.import.id);
    expect(n).toBe(BLOCKS);
    expect(view.status).toBe("extracted");
    expect(view.job).toMatchObject({ status: "succeeded", progress: 100 });
    expect(view.items.map((i: { payload: { prompt: string } }) => i.payload.prompt)).toEqual([
      "What does len([]) return?",
      "Which keyword defines a function?",
    ]);
    // The finished job no longer keeps the extracted text.
    const [row] = await db.select().from(contentJobs).where(eq(contentJobs.id, job.id));
    expect(row!.cursor).toBeNull();
  });

  it("reads a PDF in steps too, keeping its page citations", async () => {
    const pdf = new Uint8Array(
      buildPdf([
        {
          texts: column(["1. What does len([]) return?", "a) 1", { text: "b) 0", bold: true }]),
        },
      ]),
    );
    const { status, body } = await upload("week3.pdf", pdf);
    expect(status).toBe(202);
    for (let i = 0; i < 10; i++) {
      const res = await advance(body.import.job.id);
      expect(res.status).toBe(200);
      if (res.body.job.status === "succeeded") break;
    }
    const { view } = await segmentCount(body.import.id);
    expect(view.status).toBe("extracted");
    expect(view.items).toHaveLength(1);
    expect(view.items[0].payload).toMatchObject({
      prompt: "What does len([]) return?",
      correctOptionIds: ["b"],
    });
  });

  it("resumes after a worker dies mid-import, writing each passage and question once", async () => {
    ensureJobHandlersRegistered();
    const { body } = await upload("week3.md", LONG);
    const jobId = body.import.job.id;
    // A worker extracts and saves the first batch, then dies while saving the second.
    expect(await runClaimedStep(db, (await claimJob(db, { jobId }))!)).toBe("advanced");
    expect(await runClaimedStep(db, (await claimJob(db, { jobId }))!)).toBe("advanced");
    const dying = (await claimJob(db, { jobId }))!;
    await db
      .update(contentJobs)
      .set({ lockedUntil: sql`now() - interval '1 second'` })
      .where(eq(contentJobs.id, jobId));

    // The restarted worker picks the job up from the second batch.
    const stop = new AbortController();
    const steps: string[] = [];
    await runWorker(db, {
      signal: stop.signal,
      idleMs: 10,
      onStep(result, job) {
        if (job.id !== jobId) return;
        steps.push(`${(job.cursor as { stage?: string } | null)?.stage}:${result}`);
        if (result === "succeeded") stop.abort();
      },
    });
    expect(steps).toEqual(["segments:advanced", "finish:succeeded"]);
    // The dead worker's late result is dropped.
    expect(await runClaimedStep(db, dying)).toBe("lost");

    const { n, view } = await segmentCount(body.import.id);
    expect(n).toBe(BLOCKS);
    const [items] = await db
      .select({ n: count() })
      .from(importDraftItems)
      .where(eq(importDraftItems.draftId, body.import.id));
    expect(items!.n).toBe(2);
    expect(view.status).toBe("extracted");
  });

  it("fails the import with the reason when the file cannot be read", async () => {
    // A real ZIP, big enough for a job, that passes the upload checks but has no Word body.
    const fake = zipSync(
      {
        "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types>${" ".repeat(400)}</Types>`),
        "word/other.xml": strToU8("<x/>"),
      },
      { level: 0 },
    );
    const { status, body } = await upload("broken.docx", new Uint8Array(fake));
    expect(status).toBe(202);
    const res = await advance(body.import.job.id);
    expect(res.body.job.status).toBe("failed");
    expect(res.body.job.error).toBeTruthy();
    const view = await call(importGet, "/x", alice, { params: { importId: body.import.id } });
    expect(view.body.import).toMatchObject({ status: "failed", errorMessage: res.body.job.error });
  });

  it("cancels an import part way through", async () => {
    const { body } = await upload("week3.md", LONG);
    const jobId = body.import.job.id;
    await advance(jobId);
    const cancelled = await call(cancelPost, "/x", alice, { method: "POST", params: { jobId } });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.job.status).toBe("cancelled");
    expect((await advance(jobId)).body).toMatchObject({ advanced: false });
    expect(
      (await call(cancelPost, "/x", alice, { method: "POST", params: { jobId } })).status,
    ).toBe(409);
    const view = await call(importGet, "/x", alice, { params: { importId: body.import.id } });
    expect(view.body.import).toMatchObject({
      status: "failed",
      errorMessage: "The import was cancelled.",
      items: [],
    });
  });

  it("reads a cancelled import again from its stored file, once", async () => {
    const { body } = await upload("week3.md", LONG);
    const importId = body.import.id;
    expect(
      (await call(retryPost, "/x", alice, { method: "POST", params: { importId } })).status,
    ).toBe(409);
    await call(cancelPost, "/x", alice, {
      method: "POST",
      params: { jobId: body.import.job.id },
    });
    expect(
      (await call(retryPost, "/x", bob, { method: "POST", params: { importId } })).status,
    ).toBe(404);

    const retried = await call(retryPost, "/x", alice, { method: "POST", params: { importId } });
    expect(retried.status).toBe(202);
    expect(retried.body.import).toMatchObject({ status: "processing", errorMessage: null });
    expect(retried.body.import.job.id).not.toBe(body.import.job.id);
    expect(
      (await call(retryPost, "/x", alice, { method: "POST", params: { importId } })).status,
    ).toBe(409);

    for (let i = 0; i < 10; i++) {
      const res = await advance(retried.body.import.job.id);
      if (res.body.job.status === "succeeded") break;
    }
    const { n, view } = await segmentCount(importId);
    expect(n).toBe(BLOCKS);
    expect(view.status).toBe("extracted");
    expect(view.items).toHaveLength(2);
  });

  it("drafts no questions when only study material is wanted", async () => {
    const { body } = await upload("week3.md", LONG, "material");
    for (let i = 0; i < 10; i++) {
      const res = await advance(body.import.job.id);
      if (res.body.job.status === "succeeded") break;
    }
    const { n, view } = await segmentCount(body.import.id);
    expect(n).toBe(BLOCKS);
    expect(view.items).toEqual([]);
    expect(view.warnings.map((w: { code: string }) => w.code)).toContain("material_only");
    expect((await upload("x.md", "# Hi\n", "everything")).status).toBe(400);
  });

  it("hides the job from other users", async () => {
    const { body } = await upload("week3.md", LONG);
    const jobId = body.import.job.id;
    expect((await call(jobGet, "/x", bob, { params: { jobId } })).status).toBe(404);
    expect((await advance(jobId, bob)).status).toBe(404);
    expect((await call(cancelPost, "/x", bob, { method: "POST", params: { jobId } })).status).toBe(
      404,
    );
    expect((await call(jobGet, "/x", null, { params: { jobId } })).status).toBe(401);
    const mine = await call(jobGet, "/x", alice, { params: { jobId } });
    expect(mine.body.job).toMatchObject({ status: "queued", progress: 0 });
  });
});
