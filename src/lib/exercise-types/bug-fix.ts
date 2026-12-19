import { z } from "zod";
import { baseContent, commonColumns, commonInput, defineExerciseType } from "./shared";

/**
 * Find and fix the bug. The buggy program is the question's code snippet (shown before
 * answering); the faulty line numbers and the accepted fixes are the answer key, kept on the
 * server. The student optionally picks the faulty line(s), then writes the fix.
 */

/** Lines of a program, line endings unified. Line numbers are 1-based positions in this list. */
export function codeLines(code: string): string[] {
  return code
    .replace(/\r\n|\r/g, "\n")
    .replace(/\n+$/, "")
    .split("\n");
}

export const bugFixContent = z
  .object({
    type: z.literal("bug_fix"),
    ...baseContent,
    /** The buggy program. Stored as the code snippet, so play shows it like any other code. */
    codeSnippet: z.string().trim().min(1, "write the buggy code").max(20_000),
    /** The faulty line(s), 1-based. */
    bugLines: z.array(z.number().int().min(1)).min(1, "say which line is wrong").max(50),
    /** The fixed program, plus any other fixes that are just as right. */
    fixes: z.array(z.string().trim().min(1)).min(1, "write the fixed code").max(10),
    /** Ask the student to pick the faulty line before fixing it. */
    askForLine: z.boolean().default(true),
    /** Leading indentation does not count when comparing fixes (not for Python). */
    ignoreIndentation: z.boolean().default(false),
  })
  .superRefine((value, ctx) => {
    const lineCount = codeLines(value.codeSnippet).length;
    if (value.bugLines.some((n) => n > lineCount)) {
      ctx.addIssue({
        code: "custom",
        path: ["bugLines"],
        message: `the code has only ${lineCount} line${lineCount === 1 ? "" : "s"}`,
      });
    }
    if (new Set(value.bugLines).size !== value.bugLines.length) {
      ctx.addIssue({ code: "custom", path: ["bugLines"], message: "a line is listed twice" });
    }
    value.fixes.forEach((fix, i) => {
      if (
        normalizeCode(fix, value.ignoreIndentation) ===
        normalizeCode(value.codeSnippet, value.ignoreIndentation)
      ) {
        ctx.addIssue({
          code: "custom",
          path: ["fixes", i],
          message: "a fix must change the buggy code",
        });
      }
    });
  });

/** The `exercise` column: what play needs beyond the code (never the answer). */
export const bugFixExercise = z.object({ askForLine: z.boolean() });

/**
 * Code compared as a person reads it: line endings unified, trailing spaces and blank lines
 * dropped, and runs of spaces inside a line counted as one. Leading indentation counts unless the
 * question says otherwise, because in Python it is part of the program.
 */
export function normalizeCode(code: string, ignoreIndentation: boolean): string {
  return codeLines(code.normalize("NFC"))
    .map((line) => line.replace(/\s+$/, ""))
    .filter((line) => line !== "")
    .map((line) => {
      const indent = ignoreIndentation
        ? ""
        : (line.match(/^\s*/)?.[0] ?? "").replace(/\t/g, "    ");
      return indent + line.trim().replace(/[ \t]+/g, " ");
    })
    .join("\n");
}

export const bugFix = defineExerciseType({
  type: "bug_fix",
  label: "Find and fix the bug",
  responseKind: "code_fix",
  answerKeyKind: "code_fix",
  usesOptions: false,
  // The assistant would have to invent a new bug and its fix; it does not do that.
  aiRewrite: false,
  contentSchema: bugFixContent,
  exerciseSchema: bugFixExercise,
  toRevision: (content) => ({
    ...commonColumns(content),
    options: [],
    answerKey: {
      kind: "code_fix",
      bugLines: [...content.bugLines].sort((a, b) => a - b),
      fixes: content.fixes,
      ignoreIndentation: content.ignoreIndentation ?? false,
      original: content.codeSnippet,
    },
    exercise: { askForLine: content.askForLine ?? true },
  }),
  toContentInput: (revision) => {
    const key = revision.answerKey;
    const exercise = bugFixExercise.safeParse(revision.exercise);
    return key.kind === "code_fix"
      ? {
          ...commonInput(revision),
          bugLines: key.bugLines,
          fixes: key.fixes,
          ignoreIndentation: key.ignoreIndentation,
          askForLine: exercise.success ? exercise.data.askForLine : true,
        }
      : { ...commonInput(revision), bugLines: [], fixes: [] };
  },
  responseProblem: (revision, response) => {
    if (response.kind !== "code_fix") return "This question takes fixed code.";
    if (response.code.trim() === "") return "Write your fixed code.";
    const exercise = bugFixExercise.safeParse(revision.exercise);
    const askForLine = exercise.success ? exercise.data.askForLine : true;
    const selected = response.selectedLines ?? [];
    if (askForLine && selected.length === 0) return "Pick the line that is wrong.";
    const lineCount = codeLines(revision.codeSnippet ?? "").length;
    if (selected.some((n) => n > lineCount)) return "That line is not in the code.";
    if (new Set(selected).size !== selected.length) return "Pick each line once.";
    return null;
  },
  playExtras: (revision) => {
    const exercise = bugFixExercise.safeParse(revision.exercise);
    return { bugFix: { askForLine: exercise.success ? exercise.data.askForLine : true } };
  },
});
