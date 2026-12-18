import type { QuestionType } from "@/lib/exercise-types";
import type { AnswerKey, QuestionResponse } from "@/lib/schemas";
import { normalizeText, outputLines } from "./normalize";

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
  const given = normalizeText(response.text, key.caseSensitive);
  return key.accepted.some((a) => normalizeText(a, key.caseSensitive) === given)
    ? "correct"
    : "incorrect";
};

const blanks: Grader = (key, response) => {
  if (key.kind !== "blanks" || response.kind !== "blanks") return "uncertain";
  if (response.values.length !== key.blanks.length) return "incorrect";
  return key.blanks.every((accepted, i) => {
    const given = normalizeText(response.values[i] ?? "", key.caseSensitive);
    return accepted.some((a) => normalizeText(a, key.caseSensitive) === given);
  })
    ? "correct"
    : "incorrect";
};

const output: Grader = (key, response) => {
  if (key.kind !== "text" || response.kind !== "text") return "uncertain";
  const given = outputLines(response.text, key.caseSensitive);
  return key.accepted.some((a) => equalLines(outputLines(a, key.caseSensitive), given))
    ? "correct"
    : "incorrect";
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
};
