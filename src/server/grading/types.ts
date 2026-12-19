import type { QuestionType } from "@/lib/exercise-types";
import type { AnswerKey, QuestionResponse } from "@/lib/schemas";
import { normalizeCode } from "@/lib/exercise-types/bug-fix";
import { isNearMiss } from "./near-miss";
import { exactOutput, normalizeShortAnswer, normalizeText, outputLines } from "./normalize";

export type GradingOutcome = "correct" | "incorrect" | "uncertain";

/** Grades one response against a resolved key. Shape mismatches are "uncertain", not wrong. */
export type Grader = (
  key: Exclude<AnswerKey, { kind: "unresolved" }>,
  response: QuestionResponse,
) => GradingOutcome;

const sameSet = (a: string[], b: string[]) => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((id) => right.has(id));
};

const equalLines = (a: string[], b: string[]) =>
  a.length === b.length && a.every((line, i) => line === b[i]);

const options: Grader = (key, response) => {
  if (key.kind !== "options" || response.kind !== "options") return "uncertain";
  return sameSet(response.selectedOptionIds, key.correctOptionIds) ? "correct" : "incorrect";
};

const text: Grader = (key, response) => {
  if (key.kind !== "text" || response.kind !== "text") return "uncertain";
  const given = normalizeShortAnswer(response.text, key.caseSensitive);
  if (key.accepted.some((a) => normalizeShortAnswer(a, key.caseSensitive) === given)) {
    return "correct";
  }
  // Opt-in: close answers go to the owner instead of being marked wrong.
  if (key.nearMiss && key.accepted.some((a) => isNearMiss(response.text, a, key.caseSensitive))) {
    return "uncertain";
  }
  return "incorrect";
};

const blanks: Grader = (key, response) => {
  if (key.kind !== "blanks" || response.kind !== "blanks") return "uncertain";
  if (response.values.length !== key.blanks.length) return "incorrect";
  let close = false;
  for (const [i, accepted] of key.blanks.entries()) {
    const value = response.values[i] ?? "";
    const given = normalizeText(value, key.caseSensitive);
    if (accepted.some((a) => normalizeText(a, key.caseSensitive) === given)) continue;
    // One wrong blank is enough for "incorrect", unless every miss is close and the owner opted in.
    if (key.nearMiss && accepted.some((a) => isNearMiss(value, a, key.caseSensitive))) {
      close = true;
      continue;
    }
    return "incorrect";
  }
  return close ? "uncertain" : "correct";
};

const output: Grader = (key, response) => {
  if (key.kind !== "text" || response.kind !== "text") return "uncertain";
  if (key.exactWhitespace) {
    const exact = exactOutput(response.text, key.caseSensitive);
    return key.accepted.some((a) => exactOutput(a, key.caseSensitive) === exact)
      ? "correct"
      : "incorrect";
  }
  const given = outputLines(response.text, key.caseSensitive);
  return key.accepted.some((a) => equalLines(outputLines(a, key.caseSensitive), given))
    ? "correct"
    : "incorrect";
};

/**
 * Parsons: the placed lines must be a valid order (the solution or a listed alternative), and
 * when indentation matters, every line at the right level. A distractor anywhere is wrong.
 */
const order: Grader = (key, response) => {
  if (key.kind !== "order" || response.kind !== "order") return "uncertain";
  const solutions = [{ lineIds: key.lineIds, indents: key.indents }, ...(key.alternatives ?? [])];
  const sameOrder = (s: { lineIds: string[] }) =>
    s.lineIds.length === response.lineIds.length &&
    s.lineIds.every((id, i) => id === response.lineIds[i]);
  // Indents are compared relative to the first line, so a whole answer shifted right still counts.
  const relative = (indents: number[]) => indents.map((n) => n - (indents[0] ?? 0));
  const sameIndents = (s: { indents: number[] }) => {
    const a = relative(s.indents);
    const b = relative(response.indents);
    return a.length === b.length && a.every((n, i) => n === b[i]);
  };
  return solutions.some((s) => sameOrder(s) && (!key.indentMatters || sameIndents(s)))
    ? "correct"
    : "incorrect";
};

/**
 * Write code. The browser ran the tests and reported which passed, so the outcome is only as
 * trustworthy as the student's own browser: the attempt is stored as practice, checked by "self",
 * and never scored. Every reported test passed → correct; otherwise incorrect. (Whether the report
 * covers exactly the exercise's tests is checked before grading, in `responseProblem`.)
 */
const codeRun: Grader = (key, response) => {
  if (key.kind !== "reference" || response.kind !== "code_run") return "uncertain";
  return response.results.length > 0 && response.results.every((r) => r.passed)
    ? "correct"
    : "incorrect";
};

/**
 * Find and fix the bug. Picking a wrong line, or handing back the program unchanged, is wrong.
 * A fix that matches an accepted fix (spacing aside) is right. Any other change could be a valid
 * fix the author did not list, so it is "uncertain" for the owner to judge, never "incorrect".
 */
const codeFix: Grader = (key, response) => {
  if (key.kind !== "code_fix" || response.kind !== "code_fix") return "uncertain";
  const picked = response.selectedLines;
  if (picked && picked.length > 0) {
    const right = new Set(key.bugLines);
    if (picked.length !== right.size || !picked.every((n) => right.has(n))) return "incorrect";
  }
  const given = normalizeCode(response.code, key.ignoreIndentation);
  if (key.original !== undefined && normalizeCode(key.original, key.ignoreIndentation) === given) {
    return "incorrect";
  }
  if (key.fixes.some((fix) => normalizeCode(fix, key.ignoreIndentation) === given)) {
    return "correct";
  }
  return "uncertain";
};

/**
 * One server-side grader per exercise type. A record over every type, so a type added to the
 * registry without a grader does not compile.
 */
export const GRADERS: { [T in QuestionType]: Grader } = {
  mcq_single: options,
  mcq_multi: options,
  short_answer: text,
  fill_blank: blanks,
  output_prediction: output,
  parsons: order,
  bug_fix: codeFix,
  write_code: codeRun,
};
