import type { OwnerQuestionView } from "@/lib/client/types";

/**
 * The editor's view of a Parsons problem: the solution as code (indentation kept), distractor
 * lines, and other valid orders as line numbers. These helpers turn that into the question
 * content the server validates, and back.
 */
export type ParsonsDraft = {
  /** The solution, one line per code line; indentation becomes the indent level. */
  solution: string;
  /** Lines that do not belong, one per line. */
  distractors: string;
  indentMatters: boolean;
  /** Other valid orders, one per line, as solution line numbers: "2, 1, 3". */
  alternatives: string;
};

export const emptyParsons = (): ParsonsDraft => ({
  solution: "",
  distractors: "",
  indentMatters: true,
  alternatives: "",
});

/**
 * A random line id. Ids must not follow the position, or the answer could be read from them, so
 * each save gets new ones (a save is a new revision anyway).
 */
export function newLineId(): string {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return `l${[...bytes].map((b) => b.toString(36).padStart(2, "0")).join("")}`.slice(0, 13);
}

/**
 * Lines with indent levels from pasted code: tabs count as four spaces, and each distinct amount
 * of leading space is one level deeper than the one before (so 2- and 4-space code both work).
 */
export function solutionLines(code: string): { text: string; indent: number }[] {
  const lines = code
    .replace(/\t/g, "    ")
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim() !== "");
  const widths = [...new Set(lines.map((l) => l.length - l.trimStart().length))].sort(
    (a, b) => a - b,
  );
  return lines.map((line) => ({
    text: line.trim(),
    indent: widths.indexOf(line.length - line.trimStart().length),
  }));
}

/** Question content for the server, or the reason it cannot be built yet. */
export function parsonsToInput(
  draft: ParsonsDraft,
  makeId: () => string = newLineId,
): { lines: unknown[]; distractors: unknown[]; indentMatters: boolean; alternatives: unknown[] } {
  const lines = solutionLines(draft.solution).map((l) => ({ id: makeId(), ...l }));
  const distractors = draft.distractors
    .split(/\r\n|\r|\n/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ id: makeId(), text }));
  const alternatives = draft.alternatives
    .split(/\r\n|\r|\n/)
    .map((row) => row.trim())
    .filter(Boolean)
    .map((row) => ({
      // Unknown numbers become ids the server rejects, so a typo is reported, not dropped.
      lineIds: row
        .split(/[\s,]+/)
        .filter(Boolean)
        .map((n) => lines[Number(n) - 1]?.id ?? `missing-${n}`),
    }));
  return { lines, distractors, indentMatters: draft.indentMatters, alternatives };
}

/** The editor's Parsons fields for a saved question. */
export function parsonsFromQuestion(q: OwnerQuestionView): ParsonsDraft {
  const key = q.answerKey;
  const exercise = q.exercise as { lines?: { id: string; text: string }[] } | null | undefined;
  if (key.kind !== "order" || !exercise?.lines) return emptyParsons();
  const text = new Map(exercise.lines.map((l) => [l.id, l.text]));
  const inSolution = new Set(key.lineIds);
  const number = new Map(key.lineIds.map((id, i) => [id, i + 1]));
  return {
    solution: key.lineIds
      .map((id, i) => `${"    ".repeat(key.indents[i] ?? 0)}${text.get(id) ?? ""}`)
      .join("\n"),
    distractors: exercise.lines
      .filter((l) => !inSolution.has(l.id))
      .map((l) => l.text)
      .join("\n"),
    indentMatters: key.indentMatters ?? true,
    alternatives: (key.alternatives ?? [])
      .map((a) => a.lineIds.map((id) => number.get(id) ?? "?").join(", "))
      .join("\n"),
  };
}
