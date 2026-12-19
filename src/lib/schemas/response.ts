import { z } from "zod";

export const responseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("options"), selectedOptionIds: z.array(z.string().min(1)) }),
  z.object({ kind: z.literal("text"), text: z.string() }),
  z.object({ kind: z.literal("blanks"), values: z.array(z.string()) }),
  // Parsons: the lines the student placed, in order, and each line's indent level.
  z.object({
    kind: z.literal("order"),
    lineIds: z.array(z.string().min(1).max(64)).max(60),
    indents: z.array(z.number().int().min(0).max(8)).max(60),
  }),
]);

export type QuestionResponse = z.infer<typeof responseSchema>;
