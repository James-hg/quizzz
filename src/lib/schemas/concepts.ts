import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);

export const conceptNameSchema = text(80);
export const methodTagsSchema = z.array(text(40)).max(8);

export const createConceptSchema = z.object({
  name: conceptNameSchema,
  description: z.string().trim().max(500).default(""),
  methodTags: methodTagsSchema.default([]),
});
export type CreateConceptInput = z.infer<typeof createConceptSchema>;

/** `approve: true` accepts an AI suggestion (and its proposed question links). */
export const updateConceptSchema = z
  .object({
    name: conceptNameSchema,
    description: z.string().trim().max(500),
    methodTags: methodTagsSchema,
    approve: z.literal(true),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");
export type UpdateConceptInput = z.infer<typeof updateConceptSchema>;

export const mergeConceptSchema = z.object({ intoId: z.uuid() });

/** A contrast always carries the clue that tells the two topics apart. */
export const createContrastSchema = z.object({
  conceptAId: z.uuid(),
  conceptBId: z.uuid(),
  distinguishingClue: text(500),
});
export type CreateContrastInput = z.infer<typeof createContrastSchema>;

export const updateContrastSchema = z
  .object({ distinguishingClue: text(500), approve: z.literal(true) })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");

export const setQuestionConceptsSchema = z.object({
  concepts: z
    .array(
      z.object({ conceptId: z.uuid(), role: z.enum(["primary", "secondary"]).default("primary") }),
    )
    .max(6),
});

export const suggestConceptsRequestSchema = z.object({ courseId: z.uuid() });

/** What the model is asked to return. A proposal only: everything starts unapproved. */
export const suggestedConceptsSchema = z.object({
  concepts: z
    .array(
      z.object({
        name: conceptNameSchema,
        description: z.string().trim().max(300).default(""),
        methodTags: methodTagsSchema.default([]),
        /** Labels (Q1, Q2, ...) of the questions that test this topic. */
        questions: z.array(z.string().trim().max(10)).max(40).default([]),
      }),
    )
    .max(12),
  contrasts: z
    .array(
      z.object({
        a: conceptNameSchema,
        b: conceptNameSchema,
        clue: text(500),
      }),
    )
    .max(8)
    .default([]),
});
export type SuggestedConcepts = z.infer<typeof suggestedConceptsSchema>;
