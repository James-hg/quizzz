import { z } from "zod";

/** Code keeps its indentation; only trailing space is dropped. */
const code = z
  .string()
  .max(2000)
  .transform((v) => v.trimEnd())
  .refine((v) => v.trim() !== "", "Write the code of this step");

export const MAX_STEPS = 20;

export const solutionStepSchema = z.object({
  instruction: z.string().trim().min(1).max(500),
  code,
  explanation: z.string().trim().max(1000).default(""),
  alternatives: z.array(code).max(10).default([]),
  /** Positions (from 0) of the steps that must come first. Left out: every earlier step. */
  dependsOn: z.array(z.number().int().min(0)).max(MAX_STEPS).optional(),
  sourceSegmentIds: z.array(z.uuid()).max(10).default([]),
});

export const solutionInputSchema = z
  .object({
    methodLabel: z.string().trim().min(1).max(80),
    steps: z.array(solutionStepSchema).min(2).max(MAX_STEPS),
  })
  .superRefine((value, ctx) => {
    value.steps.forEach((step, i) => {
      // Only earlier steps, so there can be no cycle.
      if (step.dependsOn?.some((d) => d >= i)) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", i, "dependsOn"],
          message: "a step can only depend on earlier steps",
        });
      }
    });
  });
export type SolutionInput = z.infer<typeof solutionInputSchema>;
