import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { QuestionResponse } from "@/lib/schemas";
import type { TemplateSpec } from "@/lib/variants/template";
import { user } from "./auth";
import { courses } from "./courses";
import { assistanceLevel, evidenceStatus, helpAction, hintOrigin, reviewState } from "./enums";
import { questionRevisions, questions } from "./questions";
import { schedulerPolicies } from "./scheduler";
import { attempts, studySessions } from "./sessions";

const HINT_LEVELS_SQL = sql`('conceptual_hint', 'next_step_hint', 'partial_example', 'full_explanation')`;
const tz = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A topic in a course (for example "loops vs recursion"). `approved` is false while it is only an
 * AI suggestion: it then does not count anywhere until the owner approves it.
 */
export const concepts = pgTable(
  "concepts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    /** Short labels for the kind of method, e.g. "recursion", "indexing". */
    methodTags: text("method_tags")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    origin: text("origin").$type<"manual" | "ai_proposed">().notNull().default("manual"),
    approved: boolean("approved").notNull().default(true),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    unique("concepts_course_name_uq").on(t.courseId, t.name),
    index("concepts_owner_id_idx").on(t.ownerId),
    check("concepts_origin_chk", sql`${t.origin} in ('manual', 'ai_proposed')`),
  ],
);

/**
 * Two topics students mix up, and the clue that tells them apart. The clue is required. The pair
 * is stored once, with `concept_a_id < concept_b_id`.
 */
export const conceptContrasts = pgTable(
  "concept_contrasts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    conceptAId: uuid("concept_a_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    conceptBId: uuid("concept_b_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    distinguishingClue: text("distinguishing_clue").notNull(),
    origin: text("origin").$type<"manual" | "ai_proposed">().notNull().default("manual"),
    approved: boolean("approved").notNull().default(true),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("concept_contrasts_pair_uq").on(t.conceptAId, t.conceptBId),
    index("concept_contrasts_course_idx").on(t.courseId),
    check("concept_contrasts_order_chk", sql`${t.conceptAId} < ${t.conceptBId}`),
    check("concept_contrasts_clue_chk", sql`length(btrim(${t.distinguishingClue})) > 0`),
    check("concept_contrasts_origin_chk", sql`${t.origin} in ('manual', 'ai_proposed')`),
  ],
);

/** Which topics a question tests. An unapproved link is a suggestion and counts for nothing. */
export const questionConcepts = pgTable(
  "question_concepts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    role: text("role").$type<"primary" | "secondary">().notNull().default("primary"),
    origin: text("origin").$type<"manual" | "ai_proposed">().notNull().default("manual"),
    approved: boolean("approved").notNull().default(true),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("question_concepts_uq").on(t.questionId, t.conceptId),
    index("question_concepts_concept_idx").on(t.conceptId),
    check("question_concepts_role_chk", sql`${t.role} in ('primary', 'secondary')`),
    check("question_concepts_origin_chk", sql`${t.origin} in ('manual', 'ai_proposed')`),
  ],
);

/** Reusable hint text for a question revision: the fallback when the AI is unavailable. */
export const approvedHints = pgTable(
  "approved_hints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Hints are content, not history: they go with their revision when it is deleted.
    questionRevisionId: uuid("question_revision_id")
      .notNull()
      .references(() => questionRevisions.id, { onDelete: "cascade" }),
    level: assistanceLevel("level").notNull(),
    text: text("text").notNull(),
    // Source segments the hint is based on. An array, so the database does not enforce them.
    sourceSegmentIds: uuid("source_segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    origin: hintOrigin("origin").notNull(),
    evidenceStatus: evidenceStatus("evidence_status").notNull().default("unresolved"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("approved_hints_revision_level_uq").on(t.questionRevisionId, t.level),
    check("approved_hints_level_chk", sql`${t.level} in ${HINT_LEVELS_SQL}`),
  ],
);

/**
 * One request for help, recorded before the student answers, so it belongs to a turn
 * (session, question, pass) rather than to an attempt that does not exist yet. A question can
 * have two turns in one session (first try and retry). When the answer is submitted the
 * attempt id is filled in once; nothing else about an event changes.
 */
export const helpEvents = pgTable(
  "help_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => studySessions.id, { onDelete: "restrict" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    questionRevisionId: uuid("question_revision_id")
      .notNull()
      .references(() => questionRevisions.id, { onDelete: "restrict" }),
    /** 1 for the first try, 2 for the single retry. Matches attempts.pass. */
    pass: smallint("pass").notNull().default(1),
    action: helpAction("action").notNull(),
    level: assistanceLevel("level").notNull(),
    /** The reusable hint shown, if one was used. */
    approvedHintId: uuid("approved_hint_id").references(() => approvedHints.id, {
      onDelete: "restrict",
    }),
    /** Generated text exactly as shown to the student, kept as evidence of what they saw. */
    contentText: text("content_text"),
    sourceSegmentIds: uuid("source_segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    provider: text("provider"),
    model: text("model"),
    promptVersion: text("prompt_version"),
    latencyMs: integer("latency_ms"),
    /** Set once, when the answer this help preceded is submitted. */
    attemptId: uuid("attempt_id").references(() => attempts.id, { onDelete: "restrict" }),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("help_events_turn_idx").on(t.sessionId, t.questionId, t.pass),
    index("help_events_user_id_idx").on(t.userId),
    index("help_events_attempt_id_idx").on(t.attemptId),
    check("help_events_pass_chk", sql`${t.pass} in (1, 2)`),
    check("help_events_level_chk", sql`${t.level} in ${HINT_LEVELS_SQL}`),
    check(
      "help_events_content_chk",
      sql`${t.approvedHintId} is not null or ${t.contentText} is not null`,
    ),
  ],
);

/**
 * "Why was I wrong?": what the model said about one stored answer, one row per disclosure level,
 * so asking again shows the same text and uses no quota. The row is inserted empty to claim the
 * work before the model is called, so two requests at once make one call.
 */
export const answerExplanations = pgTable(
  "answer_explanations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    attemptId: uuid("attempt_id")
      .notNull()
      .references(() => attempts.id, { onDelete: "restrict" }),
    /** "verdict" while a retry is still to come (nothing gives the answer away), "full" after. */
    disclosure: text("disclosure").$type<"verdict" | "full">().notNull(),
    /** Null while it is being written. */
    content: jsonb("content").$type<ExplanationContent>(),
    sourceSegmentIds: uuid("source_segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    provider: text("provider"),
    model: text("model"),
    promptVersion: text("prompt_version"),
    latencyMs: integer("latency_ms"),
    /** The answer to "Did this help?"; null until the student says. */
    helpful: boolean("helpful"),
    claimedAt: tz("claimed_at").notNull().defaultNow(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("answer_explanations_attempt_uq").on(t.attemptId, t.disclosure),
    index("answer_explanations_user_id_idx").on(t.userId),
    check("answer_explanations_disclosure_chk", sql`${t.disclosure} in ('verdict', 'full')`),
  ],
);

export type ExplanationContent = {
  likelyThinking: string;
  whyItFails: string;
  checkNextTime: string;
  sourceSupported: boolean;
  uncertainty?: string;
};

/**
 * A worked solution of one question revision: the steps of one method. A question may have
 * several (other methods). Saving an edit adds a new version and supersedes the old one, so
 * step answers already given keep pointing at the steps they were graded against.
 */
export const workedSolutions = pgTable(
  "worked_solutions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Content, not history: it goes with its revision when a never-attempted question is deleted.
    questionRevisionId: uuid("question_revision_id")
      .notNull()
      .references(() => questionRevisions.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    methodLabel: text("method_label").notNull(),
    version: integer("version").notNull().default(1),
    status: text("status")
      .$type<"unreviewed" | "human_reviewed" | "superseded">()
      .notNull()
      .default("unreviewed"),
    origin: text("origin").$type<"manual" | "ai_proposed" | "sample">().notNull().default("manual"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("worked_solutions_revision_idx").on(t.questionRevisionId),
    index("worked_solutions_owner_idx").on(t.ownerId),
    check(
      "worked_solutions_status_chk",
      sql`${t.status} in ('unreviewed', 'human_reviewed', 'superseded')`,
    ),
    check("worked_solutions_origin_chk", sql`${t.origin} in ('manual', 'ai_proposed', 'sample')`),
  ],
);

export const solutionSteps = pgTable(
  "solution_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    solutionId: uuid("solution_id")
      .notNull()
      .references(() => workedSolutions.id, { onDelete: "cascade" }),
    ordinal: smallint("ordinal").notNull(),
    /** What this step does, in words. Shown even when the step is blank. */
    instruction: text("instruction").notNull(),
    /** The code of the step, as shown in a worked example. */
    code: text("code").notNull(),
    explanation: text("explanation").notNull().default(""),
    /** Other ways of writing the step that are just as right. */
    alternatives: jsonb("alternatives").$type<string[]>().notNull().default([]),
    /** Ordinals of the steps that must come before this one. */
    dependsOn: jsonb("depends_on").$type<number[]>().notNull().default([]),
    sourceSegmentIds: uuid("source_segment_ids")
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
  },
  (t) => [unique("solution_steps_ordinal_uq").on(t.solutionId, t.ordinal)],
);

/** One step of a guided example, as far as the student has got: who put it there. */
export type CompletedStep = { code: string; by: "shown" | "answered" | "revealed" };

/**
 * A worked or faded example a student is working through. `level` is how many steps were left
 * blank. This is supported practice: it never creates an attempt, so it is never independent
 * evidence. It is history all the same (what the student was shown), so the question is kept.
 */
export const guidedActivities = pgTable(
  "guided_activities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    /** The question whose solution is the example. */
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    /** The question the student was stuck on, when the example was offered from one. */
    sourceQuestionId: uuid("source_question_id"),
    /** The solution being followed; it changes if the student takes another method. */
    solutionId: uuid("solution_id")
      .notNull()
      .references(() => workedSolutions.id, { onDelete: "restrict" }),
    level: smallint("level").notNull(),
    completed: jsonb("completed").$type<CompletedStep[]>().notNull(),
    misses: smallint("misses").notNull().default(0),
    status: text("status").$type<"active" | "completed">().notNull().default("active"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("guided_activities_user_idx").on(t.userId, t.courseId),
    index("guided_activities_question_idx").on(t.questionId),
    check("guided_activities_status_chk", sql`${t.status} in ('active', 'completed')`),
  ],
);

/** Each answer to a blank step, kept like any answer: never changed or removed. */
export const stepAttempts = pgTable(
  "step_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    activityId: uuid("activity_id")
      .notNull()
      .references(() => guidedActivities.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    answer: text("answer").notNull(),
    matched: boolean("matched").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("step_attempts_user_key_uq").on(t.userId, t.idempotencyKey),
    index("step_attempts_activity_idx").on(t.activityId),
  ],
);

/** An owner's template on one question: what may vary and how the answer is computed. */
export const variantTemplates = pgTable(
  "variant_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Content, not history: it goes with its question when a never-attempted one is deleted.
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    spec: jsonb("spec").$type<TemplateSpec>().notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [unique("variant_templates_question_uq").on(t.questionId)],
);

/** One instance made from a template: its parent, what changed, and that it was checked. */
export const generatedVariants = pgTable(
  "generated_variants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    parentQuestionId: uuid("parent_question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    /** The new question. */
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "cascade" }),
    /** The values used, and their canonical text so none is made twice. */
    params: jsonb("params").$type<Record<string, number | string>>().notNull(),
    paramsKey: text("params_key").notNull(),
    validationStatus: text("validation_status").$type<"validated">().notNull().default("validated"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [
    unique("generated_variants_values_uq").on(t.parentQuestionId, t.paramsKey),
    unique("generated_variants_question_uq").on(t.questionId),
  ],
);

/**
 * "Learn a topic": predictions first, then the material, then each prediction is resolved.
 * Predictions are kept here, apart from attempts, so they can never count towards anything.
 */
export const topicLessons = pgTable(
  "topic_lessons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    completedAt: tz("completed_at"),
    /** When to check the topic again, and when that check was started. */
    checkDueAt: tz("check_due_at"),
    checkedAt: tz("checked_at"),
  },
  (t) => [index("topic_lessons_user_idx").on(t.userId, t.courseId)],
);

export const lessonPredictions = pgTable(
  "lesson_predictions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lessonId: uuid("lesson_id")
      .notNull()
      .references(() => topicLessons.id, { onDelete: "cascade" }),
    ordinal: smallint("ordinal").notNull(),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    questionRevisionId: uuid("question_revision_id")
      .notNull()
      .references(() => questionRevisions.id, { onDelete: "restrict" }),
    /** The passages that address this prediction. */
    segmentIds: uuid("segment_ids").array().notNull(),
    /** Null until the student has predicted, said they do not know, or skipped. */
    answer: text("answer").$type<"predicted" | "unsure" | "skipped">(),
    response: jsonb("response").$type<QuestionResponse>(),
    /** When the answer to it was shown. */
    resolvedAt: tz("resolved_at"),
  },
  (t) => [
    unique("lesson_predictions_ordinal_uq").on(t.lessonId, t.ordinal),
    index("lesson_predictions_question_idx").on(t.questionId),
    check(
      "lesson_predictions_answer_chk",
      sql`${t.answer} is null or ${t.answer} in ('predicted', 'unsure', 'skipped')`,
    ),
  ],
);

/** Where a student stands with one question in the review schedule. */
export const reviewStates = pgTable(
  "review_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => questions.id, { onDelete: "restrict" }),
    state: reviewState("state").notNull().default("new"),
    stepIndex: integer("step_index").notNull().default(0),
    nextDueAt: tz("next_due_at"),
    lastIndependentSuccessAt: tz("last_independent_success_at"),
    delayedSuccessCount: integer("delayed_success_count").notNull().default(0),
    distinctSuccessDays: integer("distinct_success_days").notNull().default(0),
    lapses: integer("lapses").notNull().default(0),
    policyVersion: text("policy_version")
      .notNull()
      .default("v1")
      .references(() => schedulerPolicies.version, { onDelete: "restrict" }),
    /** Why the schedule is what it is, in words the student can read. */
    lastReason: text("last_reason"),
    /** The attempt that last changed this state. */
    lastAttemptId: uuid("last_attempt_id").references(() => attempts.id, { onDelete: "set null" }),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("review_states_user_question_uq").on(t.userId, t.questionId),
    index("review_states_due_idx").on(t.userId, t.nextDueAt),
    check(
      "review_states_counts_chk",
      sql`${t.stepIndex} >= 0 and ${t.delayedSuccessCount} >= 0 and ${t.distinctSuccessDays} >= 0 and ${t.lapses} >= 0`,
    ),
  ],
);

/** Independent and assisted outcomes per concept: different evidence, kept apart. */
export const conceptEvidence = pgTable(
  "concept_evidence",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    conceptId: uuid("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "restrict" }),
    independentCorrect: integer("independent_correct").notNull().default(0),
    assistedCorrect: integer("assisted_correct").notNull().default(0),
    newProblemChecks: integer("new_problem_checks").notNull().default(0),
    lastAt: tz("last_at"),
  },
  (t) => [
    unique("concept_evidence_user_concept_uq").on(t.userId, t.conceptId),
    check(
      "concept_evidence_counts_chk",
      sql`${t.independentCorrect} >= 0 and ${t.assistedCorrect} >= 0 and ${t.newProblemChecks} >= 0`,
    ),
  ],
);
