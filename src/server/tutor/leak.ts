import type { AnswerKey } from "@/lib/schemas";

/**
 * Whether a piece of help gives away the accepted answer. Used where help must stop short of the
 * answer (a small hint, and a hint during the protected retry). It checks the pinned answer key
 * only; it cannot prove a hint is safe, it can only refuse the obvious disclosures.
 */

const normalize = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The answers a hint must not state, as words: option texts, accepted answers, blank values. */
export function answerPhrases(
  key: AnswerKey,
  options: { id: string; text: string }[],
  /** Code the student already sees (starter code, the buggy program): never an answer phrase. */
  publicCode: string[] = [],
): { phrases: string[]; optionIds: string[] } {
  const seen = new Set(publicCode.flatMap((code) => code.split("\n").map(normalize)));
  if (key.kind === "options") {
    const correct = options.filter((o) => key.correctOptionIds.includes(o.id));
    return {
      phrases: correct.map((o) => normalize(o.text)).filter(Boolean),
      optionIds: key.correctOptionIds.map(normalize).filter(Boolean),
    };
  }
  if (key.kind === "text") {
    return { phrases: key.accepted.map(normalize).filter(Boolean), optionIds: [] };
  }
  if (key.kind === "blanks") {
    return { phrases: key.blanks.flat().map(normalize).filter(Boolean), optionIds: [] };
  }
  if (key.kind === "reference") {
    // Lines of the reference solution the student cannot already see. (`leaksCode` checks the
    // whole program.)
    const lines = key.solution
      .split("\n")
      .map(normalize)
      .filter((l) => l.length > 3 && !seen.has(l));
    return { phrases: [...new Set(lines)], optionIds: [] };
  }
  if (key.kind === "code_fix") {
    // The corrected lines: lines of a fix that the buggy code does not have. Stating one gives
    // the fix away. (`leaksCode` checks the whole program on top of this.)
    const original = new Set((key.original ?? "").split("\n").map(normalize));
    const changed = key.fixes
      .flatMap((fix) => fix.split("\n").map(normalize))
      .filter((line) => line.length > 1 && !original.has(line));
    return { phrases: [...new Set(changed)], optionIds: [] };
  }
  return { phrases: [], optionIds: [] };
}

/** True when `text` states the answer: its words, or "option B" / "the answer is B". */
export function leaksAnswer(
  text: string,
  key: AnswerKey,
  options: { id: string; text: string }[],
  publicCode: string[] = [],
): boolean {
  const { phrases, optionIds } = answerPhrases(key, options, publicCode);
  const haystack = ` ${normalize(text)} `;

  for (const phrase of phrases) {
    // A one-character answer ("7", "b") appears in ordinary prose, so it only counts when the
    // text says it is the answer.
    if (phrase.length === 1) {
      const stated = new RegExp(
        `\\b(?:answer|correct|result|equals?|is|choose|pick|select|option|choice)\\s+(?:is\\s+|are\\s+)?(?:option\\s+|choice\\s+)?${escape(phrase)}\\b`,
      );
      if (stated.test(haystack.trim())) return true;
      continue;
    }
    if (haystack.includes(` ${phrase} `)) return true;
  }

  for (const id of optionIds) {
    const label = escape(id);
    const stated = new RegExp(
      `\\b(?:option|choice|answer|letter|choose|pick|select)\\s+(?:is\\s+|would be\\s+|should be\\s+)?${label}\\b`,
    );
    if (stated.test(haystack.trim())) return true;
  }
  return false;
}

// ---------------------------------------------------------------- code similarity

/**
 * The code a student must write or work out, and the code they can already see. Help may talk
 * about the code they see; it must not hand over the code they are meant to produce.
 */
export type CodeSubject = {
  answerKey: AnswerKey;
  exercise?: unknown;
  codeSnippet?: string | null;
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};

export function protectedCode(subject: CodeSubject): { programs: string[]; publicCode: string[] } {
  const key = subject.answerKey;
  const exercise = record(subject.exercise);
  const snippet = subject.codeSnippet ? [subject.codeSnippet] : [];
  if (key.kind === "reference") {
    const starter = typeof exercise.starterCode === "string" ? [exercise.starterCode] : [];
    return { programs: [key.solution], publicCode: [...starter, ...snippet] };
  }
  if (key.kind === "code_fix") {
    return { programs: key.fixes, publicCode: key.original ? [key.original] : snippet };
  }
  if (key.kind === "order") {
    // Every line is on screen; only the order (and indents) is the answer. So each line on its
    // own is public, and what is protected is the lines joined in a correct order.
    const lines = Array.isArray(exercise.lines) ? exercise.lines.map(record) : [];
    const text = new Map(
      lines
        .filter((l) => typeof l.id === "string" && typeof l.text === "string")
        .map((l) => [l.id as string, l.text as string]),
    );
    const orders = [{ lineIds: key.lineIds, indents: key.indents }, ...(key.alternatives ?? [])];
    const programs = orders
      .map((o) =>
        o.lineIds
          .map((id, i) => `${" ".repeat(4 * (o.indents[i] ?? 0))}${text.get(id) ?? ""}`)
          .join("\n"),
      )
      .filter((p) => p.trim().length > 0);
    return { programs: text.size > 0 ? programs : [], publicCode: [...text.values()] };
  }
  return { programs: [], publicCode: [] };
}

/** True for exercises whose answer is code (write code, find the bug, Parsons). */
export const isCodeExercise = (subject: CodeSubject) => protectedCode(subject).programs.length > 0;

const SHINGLE = 3;

/** Code as lowercase tokens: names, numbers, string literals and operators. Comments dropped. */
export function codeTokens(code: string): string[] {
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/(^|[^:"'])\/\/[^\n]*/g, "$1")
    .replace(/(^|\s)#(?!include|define)[^\n]*/g, "$1");
  return (
    stripped
      .normalize("NFKC")
      .toLowerCase()
      .match(
        /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|[\p{L}_][\p{L}\p{N}_]*|\d+(?:\.\d+)?|==|!=|<=|>=|\+=|-=|\*=|\/=|\*\*|\/\/|&&|\|\||->|\+\+|--|[^\s\p{L}\p{N}_]/gu,
      ) ?? []
  );
}

function shingles(code: string): Set<string> {
  const tokens = codeTokens(code);
  const out = new Set<string>();
  for (let i = 0; i + SHINGLE <= tokens.length; i++) {
    out.add(tokens.slice(i, i + SHINGLE).join("\u0001"));
  }
  return out;
}

/**
 * How much of a protected program `text` reproduces, from 0 to 1: the share of the program's
 * three-token runs that appear in the text, counting only runs the student cannot already see.
 * The best match over all accepted programs is returned.
 */
export function codeOverlap(
  text: string,
  subject: CodeSubject,
): { share: number; matched: number; total: number } {
  const { programs, publicCode } = protectedCode(subject);
  const visible = new Set(publicCode.flatMap((code) => [...shingles(code)]));
  const said = shingles(text);
  let best = { share: 0, matched: 0, total: 0 };
  for (const program of programs) {
    const secret = [...shingles(program)].filter((s) => !visible.has(s));
    if (secret.length === 0) continue;
    const matched = secret.filter((s) => said.has(s)).length;
    const share = matched / secret.length;
    if (share > best.share) best = { share, matched, total: secret.length };
  }
  return best;
}

/** The share of a program's unseen code that help may repeat before it counts as handing it over. */
export const CODE_LEAK_SHARE = 0.4;

/**
 * True when `text` hands over the code the student must produce: the reference solution, the
 * corrected program (or the corrected part of it), or a Parsons solution's lines in order.
 * Renamed variables or reformatting are not caught; this refuses copying, it cannot prove safety.
 */
export function leaksCode(text: string, subject: CodeSubject): boolean {
  const { matched, total } = codeOverlap(text, subject);
  if (total === 0) return false;
  // Short secrets (a one-token fix has about three runs) need two runs, or the only one.
  const needed = Math.min(total, Math.max(2, Math.ceil(total * CODE_LEAK_SHARE)));
  return matched >= needed;
}
