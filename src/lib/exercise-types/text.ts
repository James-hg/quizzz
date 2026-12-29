import { z } from "zod";
import { wrongAnswersSchema } from "@/lib/schemas/answer-notes";
import {
  baseContent,
  commonColumns,
  commonInput,
  defineExerciseType,
  nonEmptyAnswer,
} from "./shared";

// Program output is case sensitive by default ("True" and "true" differ in Python).
const textContent = <T extends "short_answer" | "output_prediction">(
  type: T,
  caseSensitiveDefault: boolean,
) =>
  z.object({
    type: z.literal(type),
    ...baseContent,
    accepted: z.array(nonEmptyAnswer).min(1, "needs at least 1 accepted answer"),
    caseSensitive: z.boolean().default(caseSensitiveDefault),
    /** Short answer: grade close answers as "uncertain" (owner reviews) instead of wrong. */
    nearMiss: z.boolean().optional(),
    /** Output prediction: trailing spaces and blank lines must match too. */
    exactWhitespace: z.boolean().optional(),
    wrongAnswers: wrongAnswersSchema.optional(),
  });

export const shortAnswerContent = textContent("short_answer", false);
export const outputPredictionContent = textContent("output_prediction", true);

function textType<T extends "short_answer" | "output_prediction">(
  type: T,
  label: string,
  contentSchema: ReturnType<typeof textContent<T>>,
) {
  return defineExerciseType({
    type,
    label,
    responseKind: "text",
    answerKeyKind: "text",
    usesOptions: false,
    aiRewrite: true,
    contentSchema,
    exerciseSchema: z.null(),
    toRevision: (content) => ({
      ...commonColumns(content),
      options: [],
      answerKey: {
        kind: "text",
        accepted: content.accepted,
        caseSensitive: content.caseSensitive,
        // Stored only when on, so existing keys keep their exact shape.
        ...(content.nearMiss ? { nearMiss: true } : {}),
        ...(content.exactWhitespace ? { exactWhitespace: true } : {}),
      },
      exercise: null,
      answerNotes: content.wrongAnswers?.length ? { answers: content.wrongAnswers } : null,
    }),
    toContentInput: (revision) => {
      const key = revision.answerKey;
      return key.kind === "text"
        ? {
            ...commonInput(revision),
            accepted: key.accepted,
            caseSensitive: key.caseSensitive,
            nearMiss: key.nearMiss ?? false,
            exactWhitespace: key.exactWhitespace ?? false,
            ...(revision.answerNotes?.answers
              ? { wrongAnswers: revision.answerNotes.answers }
              : {}),
          }
        : { ...commonInput(revision), accepted: [] };
    },
    responseProblem: (_revision, response) =>
      response.kind === "text" ? null : "This question takes a text answer.",
    playExtras: () => ({}),
  });
}

export const shortAnswer = textType("short_answer", "Short answer", shortAnswerContent);
export const outputPrediction = textType(
  "output_prediction",
  "Predict the output",
  outputPredictionContent,
);
