import { z } from "zod";
import type { AnswerKey } from "@/lib/schemas/answer-key";
import type { AnswerNotes } from "@/lib/schemas/answer-notes";
import type { Option } from "@/lib/schemas/options";
import type { QuestionResponse } from "@/lib/schemas/response";

/**
 * Every exercise type the app knows, in display order. The database enum, the editor, play, the
 * content checks and the eval and sample-course formats all take their list from here.
 */
export const QUESTION_TYPES = [
  "mcq_single",
  "mcq_multi",
  "short_answer",
  "fill_blank",
  "output_prediction",
  "parsons",
  "bug_fix",
  "write_code",
] as const;

export type QuestionType = (typeof QUESTION_TYPES)[number];
export type ResponseKind = QuestionResponse["kind"];
export type AnswerKeyKind = AnswerKey["kind"];

/** Fields every question has, whatever its type. */
export const baseContent = {
  prompt: z.string().trim().min(1).max(10_000),
  codeSnippet: z.string().max(20_000).nullish(),
  explanation: z.string().max(10_000).nullish(),
};

/** The question_revisions columns that hold a question's content. */
export type RevisionColumns = {
  type: QuestionType;
  prompt: string;
  codeSnippet: string | null;
  explanation: string | null;
  options: Option[];
  answerKey: AnswerKey;
  /**
   * Type-specific content shown before answering (Parsons lines, starter code and tests, ...).
   * Null for types that need nothing beyond the prompt, code snippet and options.
   */
  exercise: unknown;
  /** Notes about wrong answers. Server-only, like the answer key. */
  answerNotes: AnswerNotes | null;
};

/** What a revision needs for the per-type rules below. Never sent to the browser as is. */
export type RevisionLike = Pick<
  RevisionColumns,
  "type" | "options" | "answerKey" | "exercise" | "codeSnippet"
> & { answerNotes?: AnswerNotes | null };

export type PlayContext = { seed: string };

export type ExerciseType<T extends QuestionType = QuestionType, C = unknown> = {
  type: T;
  /** Short name for the editor and lists. */
  label: string;
  /** The shape of the student's answer. Play picks its input widget from this. */
  responseKind: ResponseKind;
  /** The answer key kind this type stores (besides `unresolved` for imported unknowns). */
  answerKeyKind: Exclude<AnswerKeyKind, "unresolved">;
  /** Choices are shown as options (multiple choice). */
  usesOptions: boolean;
  /** The AI rewrite assistant (rephrase, vary numbers, add explanation) supports this type. */
  aiRewrite: boolean;
  /** Editor content, validated. */
  contentSchema: z.ZodType<C>;
  /** Type-specific `exercise` column content. `z.null()` for types without any. */
  exerciseSchema: z.ZodType;
  /** Validated editor content → revision columns. */
  toRevision(content: C): RevisionColumns;
  /** Revision columns → editor content input (for merging a partial edit). */
  toContentInput(revision: RevisionColumns): Record<string, unknown>;
  /**
   * Lays an edit over the current editor content. Only needed where one field records something
   * about others (that a solution passed its tests), which changing them makes untrue.
   */
  mergeEdit?(
    current: Record<string, unknown>,
    edit: Record<string, unknown>,
  ): Record<string, unknown>;
  /** Why a response does not fit this question, or null when it does. Checked before grading. */
  responseProblem(revision: RevisionLike, response: QuestionResponse): string | null;
  /**
   * Extra fields play may show before the student answers. Must never reveal the answer: the
   * registry test checks every type's output against its answer key. `context.seed` identifies the
   * session item, for anything shown in a per-session order.
   */
  playExtras(revision: RevisionLike, context?: PlayContext): Record<string, unknown>;
};

/** Identity helper that keeps each definition's literal types. */
export function defineExerciseType<T extends QuestionType, C>(
  def: ExerciseType<T, C>,
): ExerciseType<T, C> {
  return def;
}

export const nonEmptyAnswer = z.string().trim().min(1, "accepted answers cannot be empty");

/** Content fields shared by the revision mapping of every type. */
export function commonColumns(content: {
  type: QuestionType;
  prompt: string;
  codeSnippet?: string | null;
  explanation?: string | null;
}) {
  return {
    type: content.type,
    prompt: content.prompt,
    codeSnippet: content.codeSnippet ?? null,
    explanation: content.explanation ?? null,
    // The types that take notes overwrite this.
    answerNotes: null as AnswerNotes | null,
  };
}

export function commonInput(revision: RevisionColumns) {
  return {
    type: revision.type,
    prompt: revision.prompt,
    codeSnippet: revision.codeSnippet,
    explanation: revision.explanation,
  };
}
