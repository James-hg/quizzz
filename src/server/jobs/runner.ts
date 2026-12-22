import "server-only";
import { recordServerError } from "@/server/app-errors/record";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/server/db";
import { contentJobs } from "@/server/db/schema";
import { ApiError, notFound } from "@/server/http/errors";

export type ContentJob = typeof contentJobs.$inferSelect;
export type JobType = ContentJob["type"];
export type JobCursor = Record<string, unknown> | null;

/** What one step reports: where to resume, how far along the job is, and whether it is done. */
export type StepOutcome = { cursor: JobCursor; progress: number; label: string; done: boolean };

export type StepContext = {
  db: Database;
  job: ContentJob;
  /**
   * Locks the job row inside `tx` and checks this step still holds the lease. Call it inside the
   * transaction that writes a step's final results, so a cancel (or a lease taken over by another
   * worker) can never interleave with them. Throws `LeaseLost` otherwise.
   */
  lockLease(tx: Database): Promise<void>;
};

export type JobHandler = {
  /** Runs one bounded step from `ctx.job.cursor`. Must be safe to repeat after a crash. */
  step(ctx: StepContext): Promise<StepOutcome>;
  /** Records a final failure on the job's subject (e.g. marks the import failed). Runs in the same transaction. */
  onFailed?(tx: Database, job: ContentJob, message: string): Promise<void>;
  /** Records a cancel on the job's subject. Runs in the same transaction. */
  onCancelled?(tx: Database, job: ContentJob): Promise<void>;
};

/** A failure retrying cannot fix (an unreadable file). Its message is shown to the user. */
export class PermanentJobError extends Error {}

/** The step no longer holds the job: it was cancelled, or its lease ran out and was taken over. */
export class LeaseLost extends Error {
  constructor() {
    super("This step no longer holds the job.");
  }
}

/** Long enough for one step: the extraction timeout is 30 seconds. */
export const DEFAULT_LEASE_MS = 120_000;
const GENERIC_ERROR = "Something went wrong while processing this file. It will be tried again.";
const GENERIC_FINAL_ERROR = "Something went wrong while processing this file.";

/** 5 s, 20 s, 80 s, ... capped at 10 minutes. */
export function defaultBackoffMs(failures: number): number {
  return Math.min(5_000 * 4 ** Math.max(0, failures - 1), 600_000);
}

const handlers = new Map<JobType, JobHandler>();

export function registerJobHandler(type: JobType, handler: JobHandler) {
  handlers.set(type, handler);
}

export function clearJobHandlers() {
  handlers.clear();
}

export async function createJob(
  db: Database,
  values: { ownerId: string; type: JobType; input: Record<string, unknown>; maxAttempts?: number },
): Promise<ContentJob> {
  const [job] = await db.insert(contentJobs).values(values).returning();
  return job!;
}

export type Claimed = { job: ContentJob; leaseToken: string };

/**
 * Claims one runnable job under a fresh lease: queued, or running with an expired lease (its worker
 * stopped). `FOR UPDATE SKIP LOCKED` plus the lease means two workers never hold the same job.
 */
export async function claimJob(
  db: Database,
  options: { jobId?: string; leaseMs?: number } = {},
): Promise<Claimed | null> {
  const leaseMs = options.leaseMs ?? DEFAULT_LEASE_MS;
  const only = options.jobId ? sql`and id = ${options.jobId}` : sql``;
  const rows = await db.execute<{ id: string; lease_token: string }>(sql`
    update content_jobs
       set status = 'running',
           lease_token = gen_random_uuid(),
           locked_until = now() + make_interval(secs => ${leaseMs / 1000}),
           updated_at = now()
     where id = (
       select id from content_jobs
        where status in ('queued', 'running')
          and run_after <= now()
          and (locked_until is null or locked_until <= now())
          ${only}
        order by run_after, created_at
        for update skip locked
        limit 1
     )
    returning id, lease_token`);
  const row = rows[0];
  if (!row) return null;
  const [job] = await db.select().from(contentJobs).where(eq(contentJobs.id, row.id));
  return { job: job!, leaseToken: row.lease_token };
}

function held(id: string, leaseToken: string) {
  return and(
    eq(contentJobs.id, id),
    eq(contentJobs.leaseToken, leaseToken),
    eq(contentJobs.status, "running"),
  );
}

export type StepResult = "advanced" | "succeeded" | "retrying" | "failed" | "lost";

/** Runs one step of a claimed job and saves its outcome, but only while the lease is still held. */
export async function runClaimedStep(
  db: Database,
  { job, leaseToken }: Claimed,
  options: { backoffMs?: (failures: number) => number } = {},
): Promise<StepResult> {
  const handler = handlers.get(job.type);
  const ctx: StepContext = {
    db,
    job,
    async lockLease(tx) {
      const [row] = await tx
        .select({ id: contentJobs.id })
        .from(contentJobs)
        .where(held(job.id, leaseToken))
        .for("update");
      if (!row) throw new LeaseLost();
    },
  };

  let outcome: StepOutcome;
  try {
    if (!handler) throw new PermanentJobError("This kind of job cannot run on this server.");
    outcome = await handler.step(ctx);
  } catch (error) {
    if (error instanceof LeaseLost) return "lost";
    return recordFailure(
      db,
      job,
      leaseToken,
      error,
      handler,
      options.backoffMs ?? defaultBackoffMs,
    );
  }

  const [saved] = await db
    .update(contentJobs)
    .set({
      cursor: outcome.cursor,
      progress: Math.max(0, Math.min(100, Math.round(outcome.progress))),
      stepLabel: outcome.label,
      status: outcome.done ? "succeeded" : "queued",
      attempts: 0,
      lastError: null,
      leaseToken: null,
      lockedUntil: null,
      runAfter: sql`now()`,
      updatedAt: sql`now()`,
      finishedAt: outcome.done ? sql`now()` : null,
    })
    .where(held(job.id, leaseToken))
    .returning({ id: contentJobs.id });
  if (!saved) return "lost";
  return outcome.done ? "succeeded" : "advanced";
}

async function recordFailure(
  db: Database,
  job: ContentJob,
  leaseToken: string,
  error: unknown,
  handler: JobHandler | undefined,
  backoffMs: (failures: number) => number,
): Promise<StepResult> {
  const failures = job.attempts + 1;
  const permanent = error instanceof PermanentJobError;
  const final = permanent || failures >= job.maxAttempts;
  if (!permanent) {
    console.error(`content job ${job.id} step failed`, error);
    await recordServerError(error, `job ${job.type}`);
  }
  const message = permanent ? error.message : final ? GENERIC_FINAL_ERROR : GENERIC_ERROR;
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [saved] = await database
      .update(contentJobs)
      .set({
        attempts: failures,
        lastError: message,
        status: final ? "failed" : "queued",
        leaseToken: null,
        lockedUntil: null,
        runAfter: sql`now() + make_interval(secs => ${backoffMs(failures) / 1000})`,
        updatedAt: sql`now()`,
        finishedAt: final ? sql`now()` : null,
      })
      .where(held(job.id, leaseToken))
      .returning();
    if (!saved) return "lost";
    if (final) await handler?.onFailed?.(database, saved, message);
    return final ? "failed" : "retrying";
  });
}

/** Resolves a job only if `userId` started it; other users' jobs are indistinguishable from missing. */
export async function getOwnedJob(db: Database, userId: string, jobId: string) {
  const [job] = await db
    .select()
    .from(contentJobs)
    .where(and(eq(contentJobs.id, jobId), eq(contentJobs.ownerId, userId)));
  if (!job) throw notFound("Job not found");
  return job;
}

/**
 * Runs one step of the user's job within this request, for servers without a worker. A job that a
 * worker holds, or that waits out a retry delay, is left alone and reported as it is.
 */
export async function advanceJob(db: Database, userId: string, jobId: string) {
  const job = await getOwnedJob(db, userId, jobId);
  if (job.status !== "queued" && job.status !== "running") return { job, advanced: false };
  const claimed = await claimJob(db, { jobId });
  if (!claimed) return { job: await getOwnedJob(db, userId, jobId), advanced: false };
  await runClaimedStep(db, claimed);
  return { job: await getOwnedJob(db, userId, jobId), advanced: true };
}

/** Stops a job. A step already running finds its lease gone and discards its result. */
export async function cancelJob(db: Database, userId: string, jobId: string) {
  return db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const [job] = await database
      .select()
      .from(contentJobs)
      .where(and(eq(contentJobs.id, jobId), eq(contentJobs.ownerId, userId)))
      .for("update");
    if (!job) throw notFound("Job not found");
    if (job.status !== "queued" && job.status !== "running") {
      throw new ApiError(409, "job_finished", "This job has already finished.");
    }
    const [cancelled] = await database
      .update(contentJobs)
      .set({
        status: "cancelled",
        stepLabel: "Cancelled",
        leaseToken: null,
        lockedUntil: null,
        updatedAt: sql`now()`,
        finishedAt: sql`now()`,
      })
      .where(and(eq(contentJobs.id, jobId), inArray(contentJobs.status, ["queued", "running"])))
      .returning();
    await handlers.get(job.type)?.onCancelled?.(database, cancelled!);
    return cancelled!;
  });
}

/** What the browser may see of a job: progress and status, never the cursor. */
export function jobView(job: ContentJob) {
  const waiting = job.status === "queued" && job.attempts > 0;
  return {
    id: job.id,
    type: job.type,
    status: job.status,
    progress: job.progress,
    stepLabel: job.stepLabel,
    error: job.status === "failed" || waiting ? job.lastError : null,
    retryAt: waiting ? job.runAfter : null,
    createdAt: job.createdAt,
    finishedAt: job.finishedAt,
  };
}

export type JobView = ReturnType<typeof jobView>;

/**
 * The worker loop behind `npm run worker`: claim any runnable job, run one step, repeat. A stop
 * signal ends the loop after the current step; a crash mid-step leaves the lease to run out.
 */
export async function runWorker(
  db: Database,
  options: {
    signal: AbortSignal;
    idleMs?: number;
    leaseMs?: number;
    onStep?: (r: StepResult, job: ContentJob) => void;
  },
) {
  const idleMs = options.idleMs ?? 1_000;
  while (!options.signal.aborted) {
    const claimed = await claimJob(db, { leaseMs: options.leaseMs });
    if (!claimed) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, idleMs);
        options.signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), {
          once: true,
        });
      });
      continue;
    }
    const result = await runClaimedStep(db, claimed);
    options.onStep?.(result, claimed.job);
  }
}
