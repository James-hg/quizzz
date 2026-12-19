process.env.AUTH_RATE_LIMIT_MAX = "1000";

import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb } from "@/server/db";
import { contentJobs } from "@/server/db/schema";
import { deleteUsers, signUpUser, type TestUser } from "@/test/users";
import {
  advanceJob,
  cancelJob,
  claimJob,
  clearJobHandlers,
  createJob,
  getOwnedJob,
  jobView,
  PermanentJobError,
  registerJobHandler,
  runClaimedStep,
  runWorker,
  type ContentJob,
  type JobHandler,
} from "./runner";

const db = getDb();
let alice: TestUser;
let bob: TestUser;

beforeAll(async () => {
  alice = await signUpUser(db);
  bob = await signUpUser(db);
});
afterAll(async () => {
  clearJobHandlers();
  await deleteUsers(db, [alice.id, bob.id]);
});

/** A three-step job that counts up in its cursor and records every step it ran. */
function countingHandler(log: { n: number }[], extra: Partial<JobHandler> = {}): JobHandler {
  return {
    async step({ job }) {
      const n = ((job.cursor?.n as number | undefined) ?? 0) + 1;
      log.push({ n });
      return { cursor: { n }, progress: (n / 3) * 100, label: `Step ${n} of 3`, done: n === 3 };
    },
    ...extra,
  };
}

const newJob = (ownerId = alice.id, maxAttempts?: number) =>
  createJob(db, { ownerId, type: "import_extract", input: { test: true }, maxAttempts });

async function reload(job: ContentJob) {
  const [row] = await db.select().from(contentJobs).where(eq(contentJobs.id, job.id));
  return row!;
}

/** Makes a held lease run out now, as if its worker had been killed. */
async function expireLease(job: ContentJob) {
  await db
    .update(contentJobs)
    .set({ lockedUntil: sql`now() - interval '1 second'` })
    .where(eq(contentJobs.id, job.id));
}

const noBackoff = { backoffMs: () => 0 };

describe("claiming", () => {
  beforeEach(() => clearJobHandlers());

  it("gives a job to exactly one of two workers claiming at once", async () => {
    const job = await newJob();
    const claims = await Promise.all(
      Array.from({ length: 6 }, () => claimJob(db, { jobId: job.id })),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    const row = await reload(job);
    expect(row.status).toBe("running");
    expect(row.leaseToken).toBe(claims.find(Boolean)!.leaseToken);
    expect(await claimJob(db, { jobId: job.id })).toBeNull();
  });

  it("lets another worker take over an expired lease, and drops the old holder's result", async () => {
    const log: { n: number }[] = [];
    registerJobHandler("import_extract", countingHandler(log));
    const job = await newJob();
    const first = (await claimJob(db, { jobId: job.id }))!;
    await expireLease(job);
    const second = (await claimJob(db, { jobId: job.id }))!;
    expect(second.leaseToken).not.toBe(first.leaseToken);

    // The first worker wakes up and finishes its step: its result is not saved.
    expect(await runClaimedStep(db, first)).toBe("lost");
    expect((await reload(job)).cursor).toBeNull();
    expect(await runClaimedStep(db, second)).toBe("advanced");
    expect((await reload(job)).cursor).toEqual({ n: 1 });
  });
});

describe("resuming", () => {
  beforeEach(() => clearJobHandlers());

  it("resumes from the saved cursor after a worker is killed mid-step", async () => {
    const log: { n: number }[] = [];
    registerJobHandler("import_extract", countingHandler(log));
    const job = await newJob();

    expect(await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!)).toBe("advanced");
    // The worker claims step 2 and dies before saving anything.
    await claimJob(db, { jobId: job.id });
    await expireLease(job);

    expect(await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!)).toBe("advanced");
    expect(await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!)).toBe("succeeded");
    // Step 1 ran once; the restarted worker went on from it rather than starting over.
    expect(log).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    const done = await reload(job);
    expect(done).toMatchObject({ status: "succeeded", progress: 100, stepLabel: "Step 3 of 3" });
    expect(done.finishedAt).not.toBeNull();
    expect(await claimJob(db, { jobId: job.id })).toBeNull();
  });

  it("completes a multi-step job purely through advance calls", async () => {
    registerJobHandler("import_extract", countingHandler([]));
    const job = await newJob();
    const seen = [];
    for (let i = 0; i < 5; i++) {
      const { job: now, advanced } = await advanceJob(db, alice.id, job.id);
      seen.push([now.status, now.progress, advanced]);
    }
    expect(seen).toEqual([
      ["queued", 33, true],
      ["queued", 67, true],
      ["succeeded", 100, true],
      ["succeeded", 100, false],
      ["succeeded", 100, false],
    ]);
  });

  it("does not run a step that a worker holds", async () => {
    const log: { n: number }[] = [];
    registerJobHandler("import_extract", countingHandler(log));
    const job = await newJob();
    await claimJob(db, { jobId: job.id });
    const { job: now, advanced } = await advanceJob(db, alice.id, job.id);
    expect(advanced).toBe(false);
    expect(now.status).toBe("running");
    expect(log).toEqual([]);
  });

  it("runs jobs in the worker loop until stopped", async () => {
    registerJobHandler("import_extract", countingHandler([]));
    const job = await newJob();
    const stop = new AbortController();
    const results: string[] = [];
    await runWorker(db, {
      signal: stop.signal,
      idleMs: 10,
      onStep(result, ran) {
        if (ran.id !== job.id) return;
        results.push(result);
        if (result === "succeeded") stop.abort();
      },
    });
    expect(results).toEqual(["advanced", "advanced", "succeeded"]);
    expect((await reload(job)).status).toBe("succeeded");
  });
});

describe("failures", () => {
  beforeEach(() => clearJobHandlers());

  it("retries a failing step with backoff, then fails it at the cap", async () => {
    const failed: string[] = [];
    registerJobHandler("import_extract", {
      async step() {
        throw new Error("database hiccup with internal details");
      },
      async onFailed(_tx, job, message) {
        failed.push(`${job.id}:${message}`);
      },
    });
    const job = await newJob(alice.id, 3);
    const results = [];
    for (let i = 0; i < 3; i++) {
      results.push(await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!, noBackoff));
    }
    expect(results).toEqual(["retrying", "retrying", "failed"]);
    const row = await reload(job);
    expect(row).toMatchObject({ status: "failed", attempts: 3 });
    // The user sees a plain message, not the internal error.
    expect(row.lastError).toBe("Something went wrong while processing this file.");
    expect(failed).toEqual([`${job.id}:${row.lastError}`]);
    expect(await claimJob(db, { jobId: job.id })).toBeNull();
  });

  it("waits out the backoff before the next try", async () => {
    registerJobHandler("import_extract", {
      async step() {
        throw new Error("flaky");
      },
    });
    const job = await newJob();
    expect(await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!)).toBe("retrying");
    expect(await claimJob(db, { jobId: job.id })).toBeNull();
    const view = jobView(await reload(job));
    expect(view.status).toBe("queued");
    expect(view.error).toMatch(/tried again/);
    expect(new Date(view.retryAt!).getTime()).toBeGreaterThan(Date.now());
  });

  it("fails at once, with its own message, on an error retrying cannot fix", async () => {
    registerJobHandler("import_extract", {
      async step() {
        throw new PermanentJobError("This file is not a valid document.");
      },
    });
    const job = await newJob(alice.id, 5);
    expect(await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!)).toBe("failed");
    expect(await reload(job)).toMatchObject({
      status: "failed",
      attempts: 1,
      lastError: "This file is not a valid document.",
    });
  });

  it("a successful step resets the failure count", async () => {
    let calls = 0;
    registerJobHandler("import_extract", {
      async step() {
        calls += 1;
        if (calls === 1) throw new Error("once");
        return { cursor: { n: 1 }, progress: 50, label: "Half", done: false };
      },
    });
    const job = await newJob();
    await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!, noBackoff);
    expect((await reload(job)).attempts).toBe(1);
    await runClaimedStep(db, (await claimJob(db, { jobId: job.id }))!, noBackoff);
    expect(await reload(job)).toMatchObject({ attempts: 0, lastError: null, status: "queued" });
  });
});

describe("cancelling and ownership", () => {
  beforeEach(() => clearJobHandlers());

  it("cancels a running job; the running step's result is dropped", async () => {
    const cancelled: string[] = [];
    registerJobHandler(
      "import_extract",
      countingHandler([], {
        async onCancelled(_tx, job) {
          cancelled.push(job.id);
        },
      }),
    );
    const job = await newJob();
    const claimed = (await claimJob(db, { jobId: job.id }))!;
    const view = await cancelJob(db, alice.id, job.id);
    expect(view.status).toBe("cancelled");
    expect(cancelled).toEqual([job.id]);
    expect(await runClaimedStep(db, claimed)).toBe("lost");
    expect(await reload(job)).toMatchObject({ status: "cancelled", cursor: null });
    await expect(cancelJob(db, alice.id, job.id)).rejects.toMatchObject({ status: 409 });
    expect(await claimJob(db, { jobId: job.id })).toBeNull();
  });

  it("hides another user's job", async () => {
    registerJobHandler("import_extract", countingHandler([]));
    const job = await newJob(alice.id);
    await expect(getOwnedJob(db, bob.id, job.id)).rejects.toMatchObject({ status: 404 });
    await expect(advanceJob(db, bob.id, job.id)).rejects.toMatchObject({ status: 404 });
    await expect(cancelJob(db, bob.id, job.id)).rejects.toMatchObject({ status: 404 });
    expect((await reload(job)).status).toBe("queued");
  });

  it("never shows the cursor", async () => {
    registerJobHandler("import_extract", countingHandler([]));
    const job = await newJob();
    await advanceJob(db, alice.id, job.id);
    expect(Object.keys(jobView(await reload(job)))).not.toContain("cursor");
  });
});
