import { z } from "zod";

/** Server-only in scored practice: never sent to the browser before submission. */
export const answerKeySchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("options"),
    correctOptionIds: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    kind: z.literal("text"),
    accepted: z.array(z.string()).min(1),
    caseSensitive: z.boolean().default(false),
    /** Opt-in: a close answer (quotes, `()`, a short phrase around it, one typo) is `uncertain`. */
    nearMiss: z.boolean().optional(),
    /** Output prediction only: trailing spaces and blank lines count. */
    exactWhitespace: z.boolean().optional(),
  }),
  // Imported questions whose correct answer could not be determined. Never gradable.
  z.object({ kind: z.literal("unresolved") }),
  // Parsons: the solution's line order and indent levels, plus other valid orders if any.
  z.object({
    kind: z.literal("order"),
    lineIds: z.array(z.string().min(1)).min(2),
    indents: z.array(z.number().int().min(0).max(8)),
    /** Indentation is part of the answer (Python). */
    indentMatters: z.boolean().default(true),
    alternatives: z
      .array(
        z.object({
          lineIds: z.array(z.string().min(1)).min(2),
          indents: z.array(z.number().int().min(0).max(8)),
        }),
      )
      .optional(),
  }),
  // Find and fix the bug: the faulty line numbers (1-based) and one or more accepted fixed programs.
  z.object({
    kind: z.literal("code_fix"),
    bugLines: z.array(z.number().int().min(1)).min(1),
    fixes: z.array(z.string().min(1)).min(1),
    /** The buggy program as shown, so handing it back unchanged can be marked wrong. */
    original: z.string().optional(),
    /** Leading indentation is ignored when comparing a fix (most languages but Python). */
    ignoreIndentation: z.boolean().default(false),
  }),
  // Write code: the author's reference solution. Server-only; shown after the student answers.
  z.object({ kind: z.literal("reference"), solution: z.string().min(1) }),
  z.object({
    kind: z.literal("blanks"),
    blanks: z.array(z.array(z.string()).min(1)).min(1),
    caseSensitive: z.boolean().default(false),
    /** Opt-in: a close answer in a blank is `uncertain` instead of wrong. */
    nearMiss: z.boolean().optional(),
  }),
]);

export type AnswerKey = z.infer<typeof answerKeySchema>;
