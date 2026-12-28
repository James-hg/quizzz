/**
 * Says what was wrong with one answer, without AI. Pure: it reads a revision and a response and
 * returns facts. The words are the browser's job (`components/play/MistakeNote.tsx`).
 *
 * It never changes a grade. It only describes what the grader has already decided, and an
 * `uncertain` answer is never described as wrong.
 */
import {
  codeLines,
  normalizeCode,
  writeCodeExercise,
  type RevisionLike,
} from "@/lib/exercise-types";
import type { Mistake } from "@/lib/mistake";
import { shortenOutput } from "@/lib/run-output";
import type { AnswerKey, QuestionResponse } from "@/lib/schemas";
import { gradeResponse, type GradingOutcome } from "@/server/grading";
import {
  exactOutput,
  normalizeShortAnswer,
  normalizeText,
  outputLines,
} from "@/server/grading/normalize";
import type { Disclosure } from "@/server/sessions/reveal";

export { MISTAKE_KINDS, type Mistake, type MistakeKind } from "@/lib/mistake";

/** The longest piece of one value that is sent back; answers can be very long. */
export const MAX_SHOWN = 200;

/** At most `MAX_SHOWN` characters of `value`, around the position `around`. */
function clip(value: string, around = 0): string {
  if (value.length <= MAX_SHOWN) return value;
  const start = Math.max(0, Math.min(around - 60, value.length - MAX_SHOWN));
  const end = start + MAX_SHOWN;
  return `${start > 0 ? "…" : ""}${value.slice(start, end)}${end < value.length ? "…" : ""}`;
}

function firstDifference(a: string, b: string): number {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i;
}

/** The candidate with the highest score; the first one listed wins a tie. */
function closest<T>(candidates: T[], score: (candidate: T) => number[]): T | undefined {
  let best: { candidate: T; score: number[] } | undefined;
  for (const candidate of candidates) {
    const current = score(candidate);
    const better =
      !best ||
      current.some(
        (n, i) => n > best!.score[i]! && current.slice(0, i).every((m, j) => m === best!.score[j]),
      );
    if (better) best = { candidate, score: current };
  }
  return best?.candidate;
}

type Differs = "capitals" | "spacing" | "both";

/**
 * Whether two texts differ only in capitals, only in spacing, or only in both. `same` is the
 * grader's own comparison, so capitals a question ignores are never reported.
 */
function formattingDifference(
  given: string,
  accepted: string,
  same: (a: string, b: string) => boolean,
): Differs | null {
  const squash = (s: string) => s.replace(/\s+/g, "");
  if (same(squash(given), squash(accepted))) return "spacing";
  if (same(given.toLowerCase(), accepted.toLowerCase())) return "capitals";
  return squash(given).toLowerCase() === squash(accepted).toLowerCase() ? "both" : null;
}

type TextKey = Extract<AnswerKey, { kind: "text" }>;

function shortAnswerMistake(key: TextKey, given: string): Mistake | null {
  const answer = normalizeShortAnswer(given, true);
  const same = (a: string, b: string) => (key.caseSensitive ? a === b : lower(a) === lower(b));
  for (const accepted of key.accepted) {
    const differs = formattingDifference(answer, normalizeShortAnswer(accepted, true), same);
    if (differs) return { kind: "capitals_or_spacing", differs };
  }
  return null;
}

const lower = (s: string) => s.toLowerCase();

/** A program's output as the grader splits it, with capitals kept for display. */
function linesOf(key: TextKey, value: string): string[] {
  if (!key.exactWhitespace) return outputLines(value, true);
  const exact = exactOutput(value, true);
  return exact === "" ? [] : exact.split("\n");
}

function outputMistake(key: TextKey, given: string): Mistake | null {
  const fold = (s: string) => (key.caseSensitive ? s : lower(s));
  const same = (a: string, b: string) => fold(a) === fold(b);
  const lines = linesOf(key, given);

  const compared = key.accepted.map((accepted) => {
    const expected = linesOf(key, accepted);
    const shared = Math.min(lines.length, expected.length);
    let first = 0;
    while (first < shared && same(lines[first]!, expected[first]!)) first++;
    // Capitals or spacing are the reason only when every line matches once they are set aside.
    let formatting: Differs | null = null;
    if (first < shared && lines.length === expected.length) {
      const all = lines.map((line, i) =>
        same(line, expected[i]!) ? "none" : formattingDifference(line, expected[i]!, same),
      );
      if (all.every((d) => d !== null)) {
        const kinds = new Set(all.filter((d) => d !== "none"));
        formatting = kinds.size === 1 ? ([...kinds][0] as Differs) : "both";
      }
    }
    return { expected, first, formatting };
  });
  const best = closest(compared, (c) => [
    c.formatting ? 1 : 0,
    c.first,
    -Math.abs(c.expected.length - lines.length),
  ]);
  if (!best) return null;

  const { expected, first, formatting } = best;
  if (formatting) return { kind: "capitals_or_spacing", differs: formatting, line: first + 1 };
  const missing = Math.max(0, expected.length - lines.length);
  const extra = Math.max(0, lines.length - expected.length);
  if (first < Math.min(lines.length, expected.length)) {
    const at = firstDifference(lines[first]!, expected[first]!);
    return {
      kind: "output_line",
      line: first + 1,
      lengthDiffers: missing + extra > 0,
      missing,
      extra,
      expected: clip(expected[first]!, at),
      got: clip(lines[first]!, at),
    };
  }
  return missing || extra ? { kind: "output_length", missing, extra } : null;
}

type BlanksKey = Extract<AnswerKey, { kind: "blanks" }>;

function blanksMistake(key: BlanksKey, values: string[]): Mistake | null {
  const wrong: number[] = [];
  key.blanks.forEach((accepted, i) => {
    const given = normalizeText(values[i] ?? "", key.caseSensitive);
    if (accepted.some((a) => normalizeText(a, key.caseSensitive) === given)) return;
    // A close answer the owner asked to check by hand is not called wrong.
    const alone = gradeResponse(
      { type: "fill_blank", answerKey: { ...key, blanks: [accepted] } },
      { kind: "blanks", values: [values[i] ?? ""] },
    );
    if (alone === "incorrect") wrong.push(i + 1);
  });
  return wrong.length ? { kind: "wrong_blanks", blanks: wrong, total: key.blanks.length } : null;
}

type OrderKey = Extract<AnswerKey, { kind: "order" }>;
type OrderResponse = Extract<QuestionResponse, { kind: "order" }>;

/**
 * The first line indented wrong. An answer shifted as a whole still counts, so the lines are
 * compared with the shift most of them share.
 */
function firstWrongIndent(given: number[], expected: number[]): number {
  const shifts = given.map((n, i) => n - (expected[i] ?? 0));
  const count = (shift: number) => shifts.filter((s) => s === shift).length;
  const shift = closest([0, ...shifts], (s) => [count(s)])!;
  return shifts.findIndex((s) => s !== shift);
}

function orderMistake(key: OrderKey, response: OrderResponse): Mistake | null {
  const solutions = [{ lineIds: key.lineIds, indents: key.indents }, ...(key.alternatives ?? [])];
  const belongs = new Set(solutions.flatMap((s) => s.lineIds));
  const foreign = response.lineIds.findIndex((id) => !belongs.has(id));
  if (foreign >= 0) return { kind: "extra_line", line: foreign + 1 };

  const prefix = (lineIds: string[]) => {
    let n = 0;
    while (n < response.lineIds.length && lineIds[n] === response.lineIds[n]) n++;
    return n;
  };
  const wrongIndents = (indents: number[]) => {
    const shifts = response.indents.map((n, i) => n - (indents[i] ?? 0));
    return Math.min(...shifts.map((shift) => shifts.filter((s) => s !== shift).length));
  };
  const best = closest(solutions, (s) => [
    prefix(s.lineIds),
    -Math.abs(s.lineIds.length - response.lineIds.length),
    -wrongIndents(s.indents),
  ])!;

  const inPlace = prefix(best.lineIds);
  const missing = Math.max(0, best.lineIds.length - response.lineIds.length);
  if (inPlace < response.lineIds.length) return { kind: "line_order", line: inPlace + 1, missing };
  if (missing) return { kind: "missing_lines", missing };
  if (!key.indentMatters) return null;
  const index = firstWrongIndent(response.indents, best.indents);
  return index >= 0 ? { kind: "indentation", line: index + 1 } : null;
}

type CodeFixKey = Extract<AnswerKey, { kind: "code_fix" }>;
type CodeFixResponse = Extract<QuestionResponse, { kind: "code_fix" }>;

function codeFixMistake(
  key: CodeFixKey,
  response: CodeFixResponse,
  outcome: GradingOutcome,
): Mistake | null {
  const lines = response.selectedLines ?? [];
  if (outcome === "uncertain") return { kind: "unlisted_fix", lines };
  const faulty = new Set(key.bugLines);
  const unchanged =
    key.original !== undefined &&
    normalizeCode(key.original, key.ignoreIndentation) ===
      normalizeCode(response.code, key.ignoreIndentation);
  if (lines.length && (lines.length !== faulty.size || !lines.every((n) => faulty.has(n)))) {
    return { kind: "wrong_line", lines, unchanged };
  }
  return unchanged ? { kind: "unchanged_code" } : null;
}

type CodeRunResponse = Extract<QuestionResponse, { kind: "code_run" }>;

const asText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

function codeRunMistake(exercise: unknown, response: CodeRunResponse): Mistake | null {
  const parsed = writeCodeExercise.safeParse(exercise);
  if (!parsed.success) return null;
  for (const test of parsed.data.tests) {
    const result = response.results.find((r) => r.testId === test.id);
    if (!result || result.passed) continue;
    const input =
      test.kind === "io"
        ? (test.stdin ?? "")
        : `${test.functionName}(${test.args.map((a) => JSON.stringify(a)).join(", ")})`;
    const kept = result.got === undefined ? null : shortenOutput(result.got);
    return {
      kind: "failing_test",
      name: test.name,
      input: clip(input),
      expected: clip(asText(test.expected)),
      // Kept longer than the other values: it is what the student has to read.
      got: kept?.got ?? null,
      shortened: Boolean(result.shortened || kept?.shortened),
      problem: result.problem ?? null,
    };
  }
  return null;
}

/**
 * Everything that can be said about an answer, correct values included. Null when the answer is
 * right, could not be checked, or has nothing more to say than "not quite". Pass the result
 * through `limitMistake` before a student sees it.
 *
 * The one thing said about an `uncertain` answer is that a bug fix is not on the author's list.
 */
export function describeMistake(
  revision: RevisionLike,
  response: QuestionResponse,
): Mistake | null {
  const key = revision.answerKey;
  if (key.kind === "unresolved") return null;
  const outcome = gradeResponse(revision, response);
  if (outcome === "correct") return null;
  if (key.kind === "code_fix") {
    return response.kind === "code_fix" ? codeFixMistake(key, response, outcome) : null;
  }
  if (outcome !== "incorrect") return null;

  if (key.kind === "options" && response.kind === "options") {
    if (revision.type === "mcq_single") {
      return { kind: "wrong_choice", optionId: response.selectedOptionIds[0]! };
    }
    const picked = new Set(response.selectedOptionIds);
    const correct = new Set(key.correctOptionIds);
    const wrongOptionIds = [...picked].filter((id) => !correct.has(id));
    const missed = [...correct].filter((id) => !picked.has(id)).length;
    return {
      kind: "wrong_choices",
      several: wrongOptionIds.length + missed > 1,
      wrongOptionIds,
      missed,
    };
  }
  if (key.kind === "text" && response.kind === "text") {
    return revision.type === "output_prediction"
      ? outputMistake(key, response.text)
      : shortAnswerMistake(key, response.text);
  }
  if (key.kind === "blanks" && response.kind === "blanks") {
    return blanksMistake(key, response.values);
  }
  if (key.kind === "order" && response.kind === "order") return orderMistake(key, response);
  if (key.kind === "reference" && response.kind === "code_run") {
    return codeRunMistake(revision.exercise, response);
  }
  return null;
}

/**
 * What of a mistake may be shown. `verdict` means a retry is still to come: positions only, never
 * a correct value, never which choice is right, and nothing from which the answer can be worked
 * out. Where the exercise is so small that the facts would give it away, less is said. Each kind
 * is rebuilt field by field, so a new field stays hidden until someone decides it may be shown.
 */
export function limitMistake(
  mistake: Mistake | null,
  disclosure: Disclosure,
  revision: RevisionLike,
): Mistake | null {
  if (!mistake || disclosure === "none") return null;
  if (disclosure === "full") return mistake;
  // The lines of a reorder exercise's solution. With two, "wrong" leaves only the other way.
  const solution = revision.answerKey.kind === "order" ? revision.answerKey.lineIds.length : 0;
  switch (mistake.kind) {
    case "wrong_choice":
      return revision.options.length > 2
        ? { kind: mistake.kind, optionId: mistake.optionId }
        : null;
    case "wrong_choices":
      // Not the number: "change all four" would be the answer. With two choices, even "one" or
      // "more than one" settles it.
      return revision.options.length > 2 ? { kind: mistake.kind, several: mistake.several } : null;
    case "output_line":
      // No counts: how many lines a loop prints is often the whole question.
      return { kind: mistake.kind, line: mistake.line, lengthDiffers: mistake.lengthDiffers };
    case "output_length":
      return { kind: mistake.kind };
    case "capitals_or_spacing":
      // "Only the capitals are wrong" all but states the answer. A line number does not.
      return mistake.line
        ? { kind: "output_line", line: mistake.line, lengthDiffers: false }
        : null;
    case "wrong_blanks":
      return { kind: mistake.kind, blanks: mistake.blanks, total: mistake.total };
    case "extra_line":
      return solution > 2 ? { kind: mistake.kind, line: mistake.line } : null;
    case "indentation":
      // Not the line: "only line 3 is indented wrong" is the answer with one fix to make.
      return solution > 2 ? { kind: mistake.kind } : null;
    case "line_order": {
      if (solution <= 2) return null;
      // With two lines left to place, naming the first wrong one gives their order.
      const open = solution - (mistake.line ?? 1) + 1;
      return open > 2 ? { kind: mistake.kind, line: mistake.line } : { kind: mistake.kind };
    }
    case "missing_lines":
      // One line left out of a correct start can only go at the end.
      return solution > 2 && (mistake.missing ?? 0) > 1 ? { kind: mistake.kind } : null;
    case "wrong_line": {
      // With the program unchanged, naming the line only when it is wrong would tell the
      // student that no line named means the right one.
      if (mistake.unchanged) return { kind: "unchanged_code" };
      // In a program this short, ruling lines out leaves only the faulty one.
      const lines = codeLines(revision.codeSnippet ?? "").filter((line) => line.trim() !== "");
      return lines.length - mistake.lines.length > 1
        ? { kind: mistake.kind, lines: mistake.lines, unchanged: false }
        : null;
    }
    case "unchanged_code":
      return { kind: mistake.kind };
    case "unlisted_fix":
    case "failing_test":
      return null;
  }
}

/** The mistake in a stored attempt, as far as it may be shown. The stored grade decides. */
export function mistakeForAttempt(
  revision: RevisionLike,
  attempt: { response: unknown; gradingOutcome: GradingOutcome },
  disclosure: Disclosure,
): Mistake | null {
  if (disclosure === "none" || attempt.gradingOutcome === "correct") return null;
  const mistake = describeMistake(revision, attempt.response as QuestionResponse);
  if (!mistake) return null;
  if ((attempt.gradingOutcome === "uncertain") !== (mistake.kind === "unlisted_fix")) return null;
  return limitMistake(mistake, disclosure, revision);
}
