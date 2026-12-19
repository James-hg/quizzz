import { z } from "zod";
import { countBlankMarkers } from "@/lib/code";
import {
  baseContent,
  commonColumns,
  commonInput,
  defineExerciseType,
  nonEmptyAnswer,
} from "./shared";

export const fillBlankContent = z
  .object({
    type: z.literal("fill_blank"),
    ...baseContent,
    blanks: z
      .array(z.array(nonEmptyAnswer).min(1, "each blank needs at least 1 accepted answer"))
      .min(1, "needs at least 1 blank"),
    caseSensitive: z.boolean().default(false),
    /** Grade close answers in a blank as "uncertain" (owner reviews) instead of wrong. */
    nearMiss: z.boolean().optional(),
  })
  .superRefine((value, ctx) => {
    // Markers (___) are optional, but when used, each one must be a blank with answers, numbered
    // across the prompt and then the code.
    const markers = countBlankMarkers(value.prompt) + countBlankMarkers(value.codeSnippet);
    if (markers > 0 && markers !== value.blanks.length) {
      ctx.addIssue({
        code: "custom",
        path: ["blanks"],
        message: `the question has ${markers} ___ marker${markers === 1 ? "" : "s"} but ${value.blanks.length} blank${value.blanks.length === 1 ? "" : "s"}`,
      });
    }
  });

export const fillBlank = defineExerciseType({
  type: "fill_blank",
  label: "Fill in the blanks",
  responseKind: "blanks",
  answerKeyKind: "blanks",
  usesOptions: false,
  aiRewrite: true,
  contentSchema: fillBlankContent,
  exerciseSchema: z.null(),
  toRevision: (content) => ({
    ...commonColumns(content),
    options: [],
    answerKey: {
      kind: "blanks",
      blanks: content.blanks,
      caseSensitive: content.caseSensitive,
      ...(content.nearMiss ? { nearMiss: true } : {}),
    },
    exercise: null,
  }),
  toContentInput: (revision) => {
    const key = revision.answerKey;
    return key.kind === "blanks"
      ? {
          ...commonInput(revision),
          blanks: key.blanks,
          caseSensitive: key.caseSensitive,
          nearMiss: key.nearMiss ?? false,
        }
      : { ...commonInput(revision), blanks: [] };
  },
  responseProblem: (revision, response) => {
    if (response.kind !== "blanks") return "This question takes one answer per blank.";
    const key = revision.answerKey;
    if (key.kind === "blanks" && response.values.length !== key.blanks.length) {
      return `Provide ${key.blanks.length} answers, one per blank.`;
    }
    return null;
  },
  // The number of blanks is all the form needs; the accepted answers stay on the server.
  playExtras: (revision) =>
    revision.answerKey.kind === "blanks" ? { blankCount: revision.answerKey.blanks.length } : {},
});
