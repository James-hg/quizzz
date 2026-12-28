import { z } from "zod";
import { shortenOutput } from "@/lib/run-output";

type TestOutput = { got?: string; shortened?: boolean };

/**
 * One test as the student's browser reports it. For a failed test it may also send what the
 * program produced, or why it did not finish. Long output is shortened, never refused.
 */
const testResult = z
  .object({
    testId: z.string().max(40),
    passed: z.boolean(),
    got: z.string().optional(),
    shortened: z.boolean().optional(),
    problem: z.enum(["error", "timeout"]).optional(),
  })
  .transform(({ got, shortened, ...result }): typeof result & TestOutput => {
    if (got === undefined) return result;
    const kept = shortenOutput(got);
    return {
      ...result,
      got: kept.got,
      ...(kept.shortened || shortened ? { shortened: true } : {}),
    };
  });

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
  // Write code: the code, and which tests the browser's runner says it passed. Self-reported.
  z.object({
    kind: z.literal("code_run"),
    code: z.string().max(20_000),
    results: z.array(testResult).max(30),
    runnerVersion: z.string().min(1).max(40),
  }),
  // Find and fix the bug: the line(s) the student thinks are wrong, and their fixed code.
  z.object({
    kind: z.literal("code_fix"),
    selectedLines: z.array(z.number().int().min(1).max(2000)).max(50).optional(),
    code: z.string().max(20_000),
  }),
]);

export type QuestionResponse = z.infer<typeof responseSchema>;
