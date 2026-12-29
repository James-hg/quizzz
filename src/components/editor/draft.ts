import { TYPE_LABELS } from "@/lib/exercise-types";
import { questionContentSchema } from "@/lib/schemas";
import {
  emptyParsons,
  parsonsFromQuestion,
  parsonsToInput,
  solutionLines,
  type ParsonsDraft,
} from "./parsons-draft";
import {
  emptyWriteCode,
  testProblem,
  writeCodeFromQuestion,
  writeCodeToInput,
  type WriteCodeDraft,
} from "./write-code-draft";
import {
  bugFixFromQuestion,
  bugFixToInput,
  emptyBugFix,
  parseLineNumbers,
  type BugFixDraft,
} from "./bug-fix-draft";
import type { OwnerQuestionView, QuestionType } from "@/lib/client/types";

/** Labels come from the exercise-type registry, so the editor lists every type there is. */
export { TYPE_LABELS };

/** Editable form state. Everything is plain strings/arrays so it maps 1:1 onto form fields. */
export type QuestionDraft = {
  type: QuestionType;
  prompt: string;
  codeSnippet: string;
  explanation: string;
  options: { id: string; text: string }[];
  correctOptionIds: string[];
  accepted: string[];
  /** One entry per blank; alternatives for a blank are separated by " | " in the UI. */
  blanks: string[][];
  caseSensitive: boolean;
  /** Short answer and fill-in: close answers are "uncertain" (you review them), not wrong. */
  nearMiss: boolean;
  /** Predict the output: trailing spaces and blank lines must match. */
  exactWhitespace: boolean;
  /** Multiple choice: a note per wrong option, by option id. */
  choiceNotes: Record<string, string>;
  /** Typed answers: notes on common wrong ones. `blank` counts from 0 and only fill-in uses it. */
  wrongAnswers: WrongAnswerDraft[];
  /** Parsons problems: the solution as code, distractors, and other valid orders. */
  parsons: ParsonsDraft;
  /** Find the bug: the wrong lines and the accepted fixes (the buggy code is `codeSnippet`). */
  bugFix: BugFixDraft;
  /** Write code: language, starter code, reference solution and the tests. */
  writeCode: WriteCodeDraft;
  approve: boolean;
};

export type WrongAnswerDraft = { blank: number; answer: string; note: string };

/** After a blank is removed: its notes go, and those of later blanks move up with them. */
export function withoutBlank(rows: WrongAnswerDraft[], removed: number): WrongAnswerDraft[] {
  return rows
    .filter((row) => row.blank !== removed)
    .map((row) => (row.blank > removed ? { ...row, blank: row.blank - 1 } : row));
}

/** Rows left completely empty are not notes. */
const writtenRows = (rows: WrongAnswerDraft[]) =>
  rows.filter((row) => row.answer.trim() || row.note.trim());

export function nextOptionId(options: { id: string }[]): string {
  let n = options.length + 1;
  while (options.some((o) => o.id === `o${n}`)) n++;
  return `o${n}`;
}

export function emptyDraft(type: QuestionType = "mcq_single"): QuestionDraft {
  return {
    type,
    prompt: "",
    codeSnippet: "",
    explanation: "",
    options: [
      { id: "o1", text: "" },
      { id: "o2", text: "" },
    ],
    correctOptionIds: [],
    accepted: [""],
    blanks: [[""]],
    caseSensitive: type === "output_prediction",
    nearMiss: false,
    exactWhitespace: false,
    choiceNotes: {},
    wrongAnswers: [],
    parsons: emptyParsons(),
    bugFix: emptyBugFix(),
    writeCode: emptyWriteCode(),
    approve: true,
  };
}

export function draftFromQuestion(q: OwnerQuestionView): QuestionDraft {
  const base = emptyDraft(q.type);
  const draft: QuestionDraft = {
    ...base,
    type: q.type,
    prompt: q.prompt,
    codeSnippet: q.codeSnippet ?? "",
    explanation: q.explanation ?? "",
    options: q.options.length > 0 ? q.options : base.options,
    // Your own questions count as reviewed. Others start unticked, so approving is a choice.
    approve: q.origin === "original",
  };
  draft.choiceNotes = { ...q.answerNotes?.choices };
  draft.wrongAnswers = (q.answerNotes?.answers ?? []).map(({ blank = 0, answer, note }) => ({
    blank,
    answer,
    note,
  }));
  const key = q.answerKey;
  if (key.kind === "options") draft.correctOptionIds = key.correctOptionIds;
  if (key.kind === "order") draft.parsons = parsonsFromQuestion(q);
  if (key.kind === "code_fix") draft.bugFix = bugFixFromQuestion(q);
  if (key.kind === "reference") draft.writeCode = writeCodeFromQuestion(q);
  if (key.kind === "text") {
    draft.accepted = key.accepted;
    draft.caseSensitive = key.caseSensitive;
    draft.nearMiss = key.nearMiss ?? false;
    draft.exactWhitespace = key.exactWhitespace ?? false;
  }
  if (key.kind === "blanks") {
    draft.blanks = key.blanks;
    draft.caseSensitive = key.caseSensitive;
    draft.nearMiss = key.nearMiss ?? false;
  }
  return draft;
}

export function parseAlternatives(value: string): string[] {
  return value
    .split("|")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Switching type keeps the prompt and shared fields and fixes up answers that no longer fit. */
export function changeType(draft: QuestionDraft, type: QuestionType): QuestionDraft {
  const correct =
    type === "mcq_single" ? draft.correctOptionIds.slice(0, 1) : draft.correctOptionIds;
  return {
    ...draft,
    type,
    correctOptionIds: correct,
    caseSensitive: type === "output_prediction" ? true : draft.caseSensitive,
    // Python is where indentation matters; the author can change it either way.
    parsons: draft.parsons,
  };
}

export type DraftErrors = Partial<
  Record<
    | "prompt"
    | "options"
    | "correctOptionIds"
    | "accepted"
    | "blanks"
    | "wrongAnswers"
    | "parsons"
    | "bugFix"
    | "writeCode"
    | "form",
    string
  >
>;

/** What the server's question schema receives (the same schema validates on the server). */
export function draftToInput(draft: QuestionDraft): Record<string, unknown> {
  const common = {
    type: draft.type,
    prompt: draft.prompt.trim(),
    codeSnippet: draft.codeSnippet.trim() === "" ? null : draft.codeSnippet,
    explanation: draft.explanation.trim() === "" ? null : draft.explanation.trim(),
  };
  if (draft.type === "mcq_single" || draft.type === "mcq_multi") {
    return {
      ...common,
      options: draft.options.map((o) => ({ id: o.id, text: o.text.trim() })),
      correctOptionIds: draft.correctOptionIds,
      // Always sent, so that clearing the last note removes it.
      choiceNotes: Object.fromEntries(
        draft.options.flatMap((o) => {
          const note = draft.choiceNotes[o.id]?.trim();
          return note && !draft.correctOptionIds.includes(o.id) ? [[o.id, note]] : [];
        }),
      ),
    };
  }
  if (draft.type === "parsons") {
    return { ...common, ...parsonsToInput(draft.parsons) };
  }
  if (draft.type === "bug_fix") {
    return { ...common, ...bugFixToInput(draft.bugFix) };
  }
  if (draft.type === "write_code") {
    return { ...common, ...writeCodeToInput(draft.writeCode) };
  }
  if (draft.type === "fill_blank") {
    return {
      ...common,
      blanks: draft.blanks.map((alts) => alts.map((a) => a.trim()).filter(Boolean)),
      caseSensitive: draft.caseSensitive,
      nearMiss: draft.nearMiss,
      wrongBlankAnswers: writtenRows(draft.wrongAnswers).map(({ blank, answer, note }) => ({
        blank,
        answer: answer.trim(),
        note: note.trim(),
      })),
    };
  }
  return {
    ...common,
    accepted: draft.accepted.map((a) => a.trim()).filter(Boolean),
    caseSensitive: draft.caseSensitive,
    ...(draft.type === "output_prediction"
      ? { exactWhitespace: draft.exactWhitespace }
      : { nearMiss: draft.nearMiss }),
    wrongAnswers: writtenRows(draft.wrongAnswers).map(({ answer, note }) => ({
      answer: answer.trim(),
      note: note.trim(),
    })),
  };
}

const FIELD_FOR_ROOT: Record<string, keyof DraftErrors> = {
  prompt: "prompt",
  options: "options",
  correctOptionIds: "correctOptionIds",
  accepted: "accepted",
  blanks: "blanks",
  choiceNotes: "options",
  wrongAnswers: "wrongAnswers",
  wrongBlankAnswers: "wrongAnswers",
  lines: "parsons",
  distractors: "parsons",
  alternatives: "parsons",
  bugLines: "bugFix",
  fixes: "bugFix",
  codeSnippet: "bugFix",
  language: "writeCode",
  starterCode: "writeCode",
  solution: "writeCode",
  tests: "writeCode",
  referenceCheck: "writeCode",
};

/**
 * `extra` is merged into what the server receives. For write-code it carries the result of
 * running the reference solution in the browser (`referenceCheck`).
 */
export function validateDraft(
  draft: QuestionDraft,
  extra: Record<string, unknown> = {},
): { ok: true; input: Record<string, unknown> } | { ok: false; errors: DraftErrors } {
  const input = { ...draftToInput(draft), ...extra };
  const errors: DraftErrors = {};

  // Friendly messages for the common mistakes before falling back to the schema's wording.
  if (!draft.prompt.trim()) errors.prompt = "Write the question.";
  if (draft.type === "mcq_single" || draft.type === "mcq_multi") {
    if (draft.options.some((o) => !o.text.trim())) errors.options = "Every option needs text.";
    else if (draft.options.length < 2) errors.options = "Add at least two options.";
    if (draft.correctOptionIds.length === 0) {
      errors.correctOptionIds = "Choose the correct answer.";
    } else if (draft.type === "mcq_single" && draft.correctOptionIds.length !== 1) {
      errors.correctOptionIds = "Choose exactly one correct answer.";
    }
  }
  const typed =
    draft.type === "short_answer" ||
    draft.type === "output_prediction" ||
    draft.type === "fill_blank";
  if (
    typed &&
    writtenRows(draft.wrongAnswers).some((row) => !row.answer.trim() || !row.note.trim())
  ) {
    errors.wrongAnswers = "Each common wrong answer needs both the answer and a note.";
  }
  if (draft.type === "parsons" && solutionLines(draft.parsons.solution).length < 2) {
    errors.parsons = "Write a solution of at least two lines.";
  }
  if (draft.type === "bug_fix") {
    const lines = parseLineNumbers(draft.bugFix.bugLines);
    if (!draft.codeSnippet.trim()) errors.bugFix = "Paste the buggy code in the Code box.";
    else if (lines.length === 0) errors.bugFix = "Say which line is wrong.";
    else if (lines.some((n) => !Number.isInteger(n) || n < 1)) {
      errors.bugFix = "Write line numbers like 3 or 3, 5.";
    } else if (draft.bugFix.fixes.every((f) => !f.trim())) {
      errors.bugFix = "Write the fixed code.";
    }
  }
  if (draft.type === "write_code") {
    const w = draft.writeCode;
    if (!w.solution.trim()) errors.writeCode = "Write the reference solution.";
    else if (w.tests.length === 0) errors.writeCode = "Add at least one test.";
    else {
      const problem = w.tests.map((t, i) => testProblem(t, i + 1)).find(Boolean);
      if (problem) errors.writeCode = problem;
    }
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const parsed = questionContentSchema.safeParse(input);
  if (parsed.success) return { ok: true, input };
  for (const issue of parsed.error.issues) {
    const field = FIELD_FOR_ROOT[String(issue.path[0])] ?? "form";
    errors[field] ??= issue.message;
  }
  return { ok: false, errors };
}
