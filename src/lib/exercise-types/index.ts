import { z } from "zod";
import type { QuestionResponse } from "@/lib/schemas/response";
import { fillBlank } from "./fill-blank";
import { bugFix } from "./bug-fix";
import { writeCode } from "./write-code";
import { mcqMulti, mcqSingle } from "./mcq";
import { parsons } from "./parsons";
import {
  QUESTION_TYPES,
  type ExerciseType,
  type PlayContext,
  type QuestionType,
  type RevisionColumns,
  type RevisionLike,
} from "./shared";
import { outputPrediction, shortAnswer } from "./text";

export * from "./shared";
export { fillBlankContent } from "./fill-blank";
export {
  isRunnableLanguage,
  writeCodeContent,
  writeCodeExercise,
  type WriteCodeTest,
} from "./write-code";
export { bugFixContent, bugFixExercise, codeLines, normalizeCode } from "./bug-fix";
export { mcqMultiContent, mcqSingleContent } from "./mcq";
export { keepsWrittenOrder, shownOptions } from "./choice-order";
export { outputPredictionContent, shortAnswerContent } from "./text";
export {
  parsonsContent,
  parsonsExercise,
  shuffleParsonsLines,
  type ParsonsExercise,
} from "./parsons";

/**
 * The registry: one definition per exercise type. Typed as a record over every type, so adding a
 * type to QUESTION_TYPES without defining it here does not compile. Server-only rules (grading)
 * live in `src/server/grading`, keyed the same way.
 */
export const EXERCISE_TYPES: { [T in QuestionType]: ExerciseType<T> } = {
  mcq_single: mcqSingle as ExerciseType<"mcq_single">,
  mcq_multi: mcqMulti as ExerciseType<"mcq_multi">,
  short_answer: shortAnswer as ExerciseType<"short_answer">,
  fill_blank: fillBlank as ExerciseType<"fill_blank">,
  output_prediction: outputPrediction as ExerciseType<"output_prediction">,
  parsons: parsons as ExerciseType<"parsons">,
  bug_fix: bugFix as ExerciseType<"bug_fix">,
  write_code: writeCode as ExerciseType<"write_code">,
};

export function exerciseType(type: QuestionType): ExerciseType {
  return EXERCISE_TYPES[type] as ExerciseType;
}

export function isQuestionType(value: string): value is QuestionType {
  return (QUESTION_TYPES as readonly string[]).includes(value);
}

export const TYPE_LABELS = Object.fromEntries(
  QUESTION_TYPES.map((t) => [t, EXERCISE_TYPES[t].label]),
) as Record<QuestionType, string>;

/** Whether the type is answered by choosing among options (multiple choice). */
export const usesOptions = (type: QuestionType) => EXERCISE_TYPES[type].usesOptions;

/** Whether the AI rewrite assistant supports a type. */
export const supportsAiRewrite = (type: QuestionType) => EXERCISE_TYPES[type].aiRewrite;

/**
 * The content fields an editor may set for a type, read from its schema, so a field added to a
 * type can be edited without listing it anywhere else.
 */
export function contentFields(type: QuestionType): string[] {
  const schema = EXERCISE_TYPES[type].contentSchema;
  if (!(schema instanceof z.ZodObject)) throw new Error(`${type}: content must be an object`);
  return Object.keys(schema.shape).filter((field) => field !== "type");
}

/** The editor content that results from an edit of the current content (not yet validated). */
export function mergeEdit(
  type: QuestionType,
  current: Record<string, unknown>,
  edit: Record<string, unknown>,
): Record<string, unknown> {
  return exerciseType(type).mergeEdit?.(current, edit) ?? { ...current, ...edit };
}

/** The response shape play collects for a type. */
export const responseKindOf = (type: QuestionType) => EXERCISE_TYPES[type].responseKind;

/** Why a response does not fit the question, or null. */
export function responseProblem(revision: RevisionLike, response: QuestionResponse) {
  return exerciseType(revision.type).responseProblem(revision, response);
}

/** Extra play fields for a revision (never the answer). */
export function playExtras(revision: RevisionLike, context?: PlayContext) {
  return exerciseType(revision.type).playExtras(revision, context);
}

/** Validates a revision's `exercise` column for its type. */
export function parseExercise(type: QuestionType, exercise: unknown) {
  return exerciseType(type).exerciseSchema.parse(exercise ?? null);
}

export type { RevisionColumns };
