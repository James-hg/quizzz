import type { OwnerQuestionView } from "@/lib/client/types";

/** Editor state for a find-the-bug question. The buggy code is the question's code field. */
export type BugFixDraft = {
  /** The wrong line numbers as typed, e.g. "3" or "3, 5". */
  bugLines: string;
  /** The fixed program, then any other fixes that are just as right. */
  fixes: string[];
  askForLine: boolean;
  ignoreIndentation: boolean;
};

export function emptyBugFix(): BugFixDraft {
  return { bugLines: "", fixes: [""], askForLine: true, ignoreIndentation: false };
}

/** "3, 5" → [3, 5]. Anything that is not a whole number is kept as NaN so validation reports it. */
export function parseLineNumbers(value: string): number[] {
  return value
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
}

export function bugFixToInput(draft: BugFixDraft): Record<string, unknown> {
  return {
    bugLines: parseLineNumbers(draft.bugLines),
    fixes: draft.fixes.filter((f) => f.trim() !== ""),
    askForLine: draft.askForLine,
    ignoreIndentation: draft.ignoreIndentation,
  };
}

export function bugFixFromQuestion(q: OwnerQuestionView): BugFixDraft {
  const key = q.answerKey;
  if (key.kind !== "code_fix") return emptyBugFix();
  const exercise = q.exercise as { askForLine?: unknown } | null | undefined;
  return {
    bugLines: key.bugLines.join(", "),
    fixes: key.fixes.length > 0 ? key.fixes : [""],
    askForLine: exercise?.askForLine !== false,
    ignoreIndentation: key.ignoreIndentation ?? false,
  };
}
