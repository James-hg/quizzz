import { z } from "zod";
import {
  QUESTION_TYPES,
  bugFixContent,
  writeCodeContent,
  exerciseType,
  fillBlankContent,
  mcqMultiContent,
  mcqSingleContent,
  outputPredictionContent,
  parsonsContent,
  shortAnswerContent,
  type RevisionColumns,
} from "@/lib/exercise-types";
import { questionImageInputSchema } from "@/lib/images";
import { optionSchema } from "./options";

/** Editor content for one question revision. */
export const questionContentSchema = z.discriminatedUnion("type", [
  mcqSingleContent,
  mcqMultiContent,
  shortAnswerContent,
  outputPredictionContent,
  fillBlankContent,
  parsonsContent,
  bugFixContent,
  writeCodeContent,
]);

export type QuestionContent = z.infer<typeof questionContentSchema>;

/** Create: content plus an explicit owner approval, which is what marks it human-reviewed. */
export const createQuestionSchema = z.intersection(
  questionContentSchema,
  z.object({
    approve: z.boolean().default(false),
    /** An image already uploaded through `POST /api/question-sets/:id/images`. */
    image: questionImageInputSchema.optional(),
  }),
);

export type { RevisionColumns };

/** Maps validated editor content onto question_revisions columns (via the type's definition). */
export function contentToRevision(content: QuestionContent): RevisionColumns {
  return exerciseType(content.type).toRevision(content);
}

/** Inverse of contentToRevision, used to merge a partial PATCH over the current revision. */
export function revisionToContentInput(rev: RevisionColumns): Record<string, unknown> {
  return exerciseType(rev.type).toContentInput({ ...rev, exercise: rev.exercise ?? null });
}

/** PATCH: any subset of content fields, merged over the current revision, then re-validated. */
export const patchQuestionSchema = z
  .object({
    type: z.enum(QUESTION_TYPES),
    prompt: z.string(),
    codeSnippet: z.string().nullable(),
    explanation: z.string().nullable(),
    options: z.array(optionSchema),
    correctOptionIds: z.array(z.string()),
    accepted: z.array(z.string()),
    blanks: z.array(z.array(z.string())),
    caseSensitive: z.boolean(),
    nearMiss: z.boolean(),
    exactWhitespace: z.boolean(),
    approve: z.boolean(),
    /** An image object replaces the image, `null` removes it, leaving it out keeps it. */
    image: questionImageInputSchema.nullable(),
  })
  .partial()
  .refine((body) => Object.keys(body).length > 0, "at least one field is required");

export type PatchQuestionInput = z.infer<typeof patchQuestionSchema>;
