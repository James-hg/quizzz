/**
 * What was wrong with one answer, as facts. The server works them out
 * (`src/server/feedback/mistake.ts`) and the browser puts them into words.
 *
 * Fields marked "full only" name or give away part of the correct answer, so they are absent
 * while a retry is pending.
 */

/** Every kind of mistake. The mistakes page and the next steps group by these. */
export const MISTAKE_KINDS = [
  "wrong_choice",
  "wrong_choices",
  "output_line",
  "output_length",
  "capitals_or_spacing",
  "wrong_blanks",
  "extra_line",
  "line_order",
  "missing_lines",
  "indentation",
  "wrong_line",
  "unchanged_code",
  "unlisted_fix",
  "failing_test",
] as const;

export type MistakeKind = (typeof MISTAKE_KINDS)[number];

/** A short name for each kind, for a list or a group heading. */
export const MISTAKE_KIND_LABELS: Record<MistakeKind, string> = {
  wrong_choice: "Wrong choice",
  wrong_choices: "Some choices wrong or missed",
  output_line: "A line of output differs",
  output_length: "Missing or extra output lines",
  capitals_or_spacing: "Only capitals or spacing differ",
  wrong_blanks: "Wrong blanks",
  extra_line: "A line that does not belong",
  line_order: "Lines out of order",
  missing_lines: "Lines missing",
  indentation: "Indentation",
  wrong_line: "Wrong line picked",
  unchanged_code: "Code not changed",
  unlisted_fix: "A fix that could not be checked",
  failing_test: "A test failed",
};

export type Mistake =
  /** One choice: the one the student picked. */
  | { kind: "wrong_choice"; optionId: string }
  /**
   * Several choices. `several`: more than one pick has to be added or taken away. Which picks are
   * wrong and how many were missed are full only.
   */
  | { kind: "wrong_choices"; several: boolean; wrongOptionIds?: string[]; missed?: number }
  /**
   * Predict output: the first line that differs (1-based). `lengthDiffers`: there are also too
   * few or too many lines; how many, and the two lines themselves, are full only.
   */
  | {
      kind: "output_line";
      line: number;
      lengthDiffers: boolean;
      missing?: number;
      extra?: number;
      expected?: string;
      got?: string;
    }
  /** Predict output: every line given is right, but there are too few or too many. */
  | { kind: "output_length"; missing?: number; extra?: number }
  /**
   * Short answer or predict output, full only. For output, `line` is the first line that
   * differs.
   */
  | { kind: "capitals_or_spacing"; differs: "capitals" | "spacing" | "both"; line?: number }
  /** Fill in the blanks: the numbers (1-based) of the wrong blanks. */
  | { kind: "wrong_blanks"; blanks: number[]; total: number }
  /** Reorder lines: where in the student's answer (1-based) a line that does not belong is. */
  | { kind: "extra_line"; line: number }
  /**
   * Reorder lines: the first line out of place, and how many lines are left out. While a retry is
   * pending there is no count, and no line when only one other order would be left.
   */
  | { kind: "line_order"; line?: number; missing?: number }
  /** Reorder lines: what is there is in order, but lines are left out at the end. */
  | { kind: "missing_lines"; missing?: number }
  /** Reorder lines: the order is right; the first line indented wrong (full only). */
  | { kind: "indentation"; line?: number }
  /** Find the bug: the line or lines the student picked are not the faulty ones. */
  | { kind: "wrong_line"; lines: number[]; unchanged: boolean }
  /** Find the bug: the program was handed back as it was. */
  | { kind: "unchanged_code" }
  /** Find the bug: a change the author did not list. Not graded as wrong. */
  | { kind: "unlisted_fix"; lines: number[] }
  /** Write code: the first test that failed. `got` is what the student's browser says. */
  | {
      kind: "failing_test";
      name: string;
      input: string;
      expected: string;
      got: string | null;
      shortened: boolean;
      problem: "error" | "timeout" | null;
    };
