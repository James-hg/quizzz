import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

/** Kinds of background content work. New kinds (AI generation, concept suggestions) add values. */
export const contentJobType = pgEnum("content_job_type", [
  "import_extract",
  "generate_questions",
  "suggest_concepts",
]);

export const contentJobStatus = pgEnum("content_job_status", [
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
]);

/**
 * Long content work, run as short resumable steps. Each step is claimed under a lease, runs within
 * the lease, and saves where to resume (`cursor`). A crashed worker's lease runs out and the next
 * claim resumes from the last saved cursor. Steps run in the `npm run worker` process, or one per
 * `POST /api/jobs/:id/advance` request where no worker runs (the hosted profile).
 */
export const contentJobs = pgTable(
  "content_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The user who started the job; AI steps check this user's consent when they run. */
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    type: contentJobType("type").notNull(),
    status: contentJobStatus("status").notNull().default("queued"),
    /** What the job works on, e.g. `{ draftId }`. Fixed when the job is created. */
    input: jsonb("input").$type<Record<string, unknown>>().notNull(),
    /** Where the next step resumes. `null` before the first step. */
    cursor: jsonb("cursor").$type<Record<string, unknown> | null>(),
    progress: integer("progress").notNull().default(0),
    stepLabel: text("step_label").notNull().default("Waiting to start"),
    /** Failed step attempts so far; reset by a successful step. */
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    lastError: text("last_error"),
    /** A step may not start before this (retry backoff). */
    runAfter: timestamp("run_after", { withTimezone: true }).notNull().defaultNow(),
    /** The holder of the current lease; a step's result is saved only under the same token. */
    leaseToken: uuid("lease_token"),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("content_jobs_owner_id_idx").on(t.ownerId),
    index("content_jobs_runnable_idx")
      .on(t.runAfter)
      .where(sql`${t.status} in ('queued', 'running')`),
    check("content_jobs_progress_range", sql`${t.progress} between 0 and 100`),
    check("content_jobs_attempts_range", sql`${t.attempts} >= 0 and ${t.maxAttempts} >= 1`),
  ],
);

/**
 * Stored files that belonged to a deleted account and still have to be removed. Written in the
 * same transaction as the deletion, so an interrupted deletion is finished by the next one.
 */
export const pendingFileDeletions = pgTable("pending_file_deletions", {
  storageKey: text("storage_key").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
