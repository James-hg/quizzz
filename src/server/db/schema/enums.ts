import { pgEnum } from "drizzle-orm/pg-core";
// Relative on purpose: drizzle-kit loads this file without the @/ path alias.
import { QUESTION_TYPES } from "../../../lib/exercise-types/shared";

export const courseLanguage = pgEnum("course_language", [
  "python",
  "java",
  "c",
  "cpp",
  "javascript",
]);
export const questionSetOrigin = pgEnum("question_set_origin", [
  "imported",
  "manual",
  "sample",
  "shared",
]);
export const questionStatus = pgEnum("question_status", ["active", "excluded", "reported"]);
// From the exercise-type registry, so the database and the app always list the same types.
export const questionType = pgEnum("question_type", QUESTION_TYPES);
export const revisionOrigin = pgEnum("revision_origin", [
  "original",
  "ai_proposed",
  "ai_variant",
  "sample",
  // Computed from an owner's question template: no model involved, still reviewed before use.
  "template_variant",
]);
export const evidenceStatus = pgEnum("evidence_status", [
  "unresolved",
  "generated_unreviewed",
  "source_linked",
  "deterministically_checked",
  "human_reviewed",
  "needs_review",
  "rejected",
]);
export const segmentKind = pgEnum("segment_kind", [
  "heading",
  "paragraph",
  "list_item",
  "table",
  "slide",
  "page",
  "code",
]);
export const linkRelationship = pgEnum("link_relationship", ["origin", "evidence"]);
export const sessionMode = pgEnum("session_mode", ["quiz", "review", "learn", "mixed", "exam"]);
export const revealMode = pgEnum("reveal_mode", ["each", "end", "requeue"]);
export const sessionState = pgEnum("session_state", ["active", "paused", "completed", "abandoned"]);
export const gradingOutcome = pgEnum("grading_outcome", ["correct", "incorrect", "uncertain"]);
// Who checked an answer: the server (graded from the answer key) or the student's own browser
// (code they ran themselves). Self-checked answers are practice evidence only.
export const attemptChecker = pgEnum("attempt_checker", ["server", "self"]);
export const activityRole = pgEnum("activity_role", ["scored", "prequestion", "practice"]);

// Strength order: the declaration order is what `max(level)` compares. Mirrors ASSISTANCE_LEVELS.
export const assistanceLevel = pgEnum("assistance_level", [
  "none",
  "conceptual_hint",
  "next_step_hint",
  "partial_example",
  "full_explanation",
  "solution_revealed",
]);
export const helpAction = pgEnum("help_action", [
  "small_hint",
  "explain_step",
  "why_wrong",
  "similar_example",
  "full_explanation",
]);
export const reviewState = pgEnum("review_state", ["new", "learning", "reviewing", "suspended"]);
export const hintOrigin = pgEnum("hint_origin", ["owner", "ai_proposed", "sample"]);

/** Which part of an answer went wrong: picking the method, or carrying it out. */
export const errorKind = pgEnum("error_kind", ["method_selection", "execution", "none"]);
