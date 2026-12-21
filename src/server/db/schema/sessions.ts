import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  smallint,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { QuestionResponse, SessionItemMeta } from "@/lib/schemas";
import type { ReportReason } from "@/lib/schemas/reports";
import { user } from "./auth";
import { courses } from "./courses";
import {
  activityRole,
  attemptChecker,
  errorKind,
  assistanceLevel,
  gradingOutcome,
  revealMode,
  sessionMode,
  sessionState,
  questionStatus,
} from "./enums";
import { schedulerPolicies } from "./scheduler";
import { questionRevisions, questionSets, questions } from "./questions";

export const studySessions = pgTable(
  "study_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    questionSetId: uuid("question_set_id").references(() => questionSets.id, {
      onDelete: "restrict",
    }),
    mode: sessionMode("mode").notNull(),
    state: sessionState("state").notNull().default("active"),
    timeBudgetMinutes: integer("time_budget_minutes"),
    elapsedSeconds: integer("elapsed_seconds").notNull().default(0),
    activeStartedAt: timestamp("active_started_at", { withTimezone: true }),
    currentIndex: integer("current_index").notNull().default(0),
    itemOrder: jsonb("item_order").$type<string[]>().notNull().default([]),
    // questionId -> revisionId, fixed when the session is created so later edits cannot
    // change what this session shows or how it grades.
    revisionIds: jsonb("revision_ids").$type<Record<string, string>>().notNull().default({}),
    // When the student sees results: after each answer, only at the end, or with wrong answers
    // retried once. Fixed at creation so a resumed session keeps its mode.
    revealMode: revealMode("reveal_mode").notNull().default("each"),
    // Questions appended for a second pass (requeue mode), each at most once, in order.
    retryOrder: jsonb("retry_order").$type<string[]>().notNull().default([]),
    policyVersion: text("policy_version")
      .notNull()
      .default("v1")
      .references(() => schedulerPolicies.version, { onDelete: "restrict" }),
    // Mixed practice: per question, the contrast it belongs to and whether the method is asked
    // first. Fixed at creation, so later edits to topics cannot change a running session.
    itemMeta: jsonb("item_meta").$type<SessionItemMeta>().notNull().default({}),
    // Focused practice ("learn" mode): the one topic the session is about. No foreign key, so
    // deleting a topic never rewrites session history.
    focusConceptId: uuid("focus_concept_id"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    index("study_sessions_user_id_idx").on(t.userId),
    index("study_sessions_course_id_idx").on(t.courseId),
    // At most one live (active or paused) session per user, question set, and mode.
    uniqueIndex("study_sessions_live_uq")
      .on(t.userId, t.questionSetId, t.mode)
      .where(sql`${t.state} in ('active', 'paused')`),
    // Course-level review and exam sessions have no question set, and Postgres treats NULLs as
    // distinct, so the index above cannot stop a second one: at most one live session per
    // user, course, and mode.
    uniqueIndex("study_sessions_live_course_uq")
      .on(t.userId, t.courseId, t.mode)
      .where(sql`${t.questionSetId} is null and ${t.state} in ('active', 'paused')`),
  ],
);

export const attempts = pgTable(
  "attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => studySessions.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    questionRevisionId: uuid("question_revision_id")
      .notNull()
      .references(() => questionRevisions.id, { onDelete: "restrict" }),
    response: jsonb("response").$type<QuestionResponse>().notNull(),
    isCorrect: boolean("is_correct"),
    gradingOutcome: gradingOutcome("grading_outcome").notNull(),
    activityRole: activityRole("activity_role").notNull().default("scored"),
    // "self" for code the student ran in their own browser (WP-C7): never scored evidence.
    checkedBy: attemptChecker("checked_by").notNull().default("server"),
    // The strongest help used before this answer, set when it is stored. Attempts are never
    // updated, so it cannot change later. "none" means answered without help.
    assistanceLevel: assistanceLevel("assistance_level").notNull().default("none"),
    // Mixed practice: the topic the student picked before solving, when the session asked, and
    // which part went wrong. Null on attempts stored before this was recorded.
    chosenConceptId: uuid("chosen_concept_id"),
    errorKind: errorKind("error_kind"),
    // 1 for the first answer to a question in a session, 2 for its single retry.
    pass: smallint("pass").notNull().default(1),
    idempotencyKey: text("idempotency_key").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("attempts_user_idempotency_uq").on(t.userId, t.idempotencyKey),
    // One answer per question per pass: the database refuses a duplicate or a second retry.
    unique("attempts_session_question_pass_uq").on(t.sessionId, t.questionId, t.pass),
    index("attempts_session_id_idx").on(t.sessionId),
    index("attempts_question_id_idx").on(t.questionId),
    index("attempts_question_revision_id_idx").on(t.questionRevisionId),
  ],
);

/** A student says a question is broken. It leaves practice until they resolve it. */
export const contentReports = pgTable(
  "content_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    /** The revision the report is about. */
    questionRevisionId: uuid("question_revision_id")
      .notNull()
      .references(() => questionRevisions.id, { onDelete: "restrict" }),
    reason: text("reason").$type<ReportReason>().notNull(),
    details: text("details").notNull().default(""),
    /** What the question's status was, so dismissing puts it back. */
    previousStatus: questionStatus("previous_status").notNull(),
    status: text("status").$type<"open" | "fixed" | "dismissed">().notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [
    index("content_reports_question_idx").on(t.questionId),
    index("content_reports_user_idx").on(t.userId, t.status),
  ],
);

/**
 * A student's recorded disagreement with how an answer was graded. The attempt keeps its own
 * grade; this is what counts from now on. One per attempt, never changed.
 */
export const gradingOverrides = pgTable(
  "grading_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    outcome: gradingOutcome("outcome").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("grading_overrides_attempt_uq").on(t.attemptId)],
);
