import { z } from "zod";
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
    contentSchema,
    exerciseSchema: z.null(),
    toRevision: (content) => ({
      ...commonColumns(content),
      options: [],
      answerKey: {
        kind: "text",
        accepted: content.accepted,
        caseSensitive: content.caseSensitive,
      },
      exercise: null,
    }),
    toContentInput: (revision) => {
      const key = revision.answerKey;
      return key.kind === "text"
        ? { ...commonInput(revision), accepted: key.accepted, caseSensitive: key.caseSensitive }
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
