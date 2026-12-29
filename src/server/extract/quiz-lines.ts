/**
 * The lines a quiz is made of besides its questions: lettered choices, `Answer: B`, an answer list
 * and `Explanation: ...`. Shared by the extractors (so these start their own block) and the
 * question detector. Uploads are untrusted: every pattern is anchored with bounded repetition, and
 * lines longer than MAX_ANSWER_LINE are never read as answers.
 */

export const MAX_ANSWER_LINE = 500;

/** `A)`, `A.`, `(A)` and `a)`. */
export const CHOICE_PREFIX = /^(?:\([A-Ha-h]\)|[A-Ha-h][.)])\s+/;

export function choiceLetter(text: string): string | undefined {
  const match = CHOICE_PREFIX.exec(text.trimStart());
  return match ? match[0].replace(/[^A-Za-z]/g, "").toUpperCase() : undefined;
}

const ANSWER_LABEL = /^(?:correct\s{1,3}answers?|answers?|ans)\s{0,3}[:：]/i;
/** "Ans. B", "Answer - B" and "Answer B". The capital keeps the end of a wrapped sentence out. */
const LOOSE_LABEL = /^(?:Correct\s{1,3}[Aa]nswers?|Answers?|Ans|ANSWERS?|ANS)(?:\s{0,3}[-–—.]|\s)/;
/** "B) 0", "B. 0" and "(B) 0". */
const LETTER_AND_TEXT = /^(?:\(([A-Ha-h])\)|([A-Ha-h])[.)])\s+(\S.*)$/;
const LIST_HEADER = /^(?:correct\s{1,3}answers|answers|answer\s{1,3}key)(?:\s{0,3}[:：]|$)/i;

/** "B", "(b)", "B, D", "B and D" -> ["B", "D"]. Anything else is null: never guessed. */
export function parseLetters(text: string): string[] | null {
  const letters: string[] = [];
  for (const part of text.trim().split(/[,&/]|\band\b/i)) {
    const match = /^\(?([A-Ha-h])[).]{0,2}$/.exec(part.trim());
    if (!match) return null;
    const letter = match[1]!.toUpperCase();
    if (!letters.includes(letter)) letters.push(letter);
  }
  return letters.length > 0 ? letters : null;
}

/** `said` is the choice's text, when the line repeats it after the letter. */
export type Answer = { letters: string[] | null; said?: string };

/** Without a colon only letters make an answer line: "Answer a few questions" is a sentence. */
function looseAnswerLine(text: string): Answer | undefined {
  const label = LOOSE_LABEL.exec(text);
  if (!label) return undefined;
  const letters = parseLetters(text.slice(label[0].length));
  return letters ? { letters } : undefined;
}

/**
 * A line labelled as the answer of the question above it. `letters` is null when what follows a
 * label with a colon cannot be read. An answer list ("Answers: 1. B") is not one of these.
 */
export function answerLine(line: string): Answer | undefined {
  const text = line.trim();
  if (text.length > MAX_ANSWER_LINE) return undefined;
  const label = ANSWER_LABEL.exec(text);
  if (!label) return looseAnswerLine(text);
  const rest = text.slice(label[0].length).trim();
  if (/^\d/.test(rest) && /^answers/i.test(text)) return undefined;
  const withText = LETTER_AND_TEXT.exec(rest);
  if (withText) {
    return { letters: [(withText[1] ?? withText[2])!.toUpperCase()], said: withText[3]! };
  }
  return { letters: parseLetters(rest) };
}

/** The start of a list of answers at the end of a document; `rest` is what shares its line. */
export function answerListHeader(line: string): { rest: string } | undefined {
  const text = line.trim();
  const label = LIST_HEADER.exec(text.slice(0, 40));
  if (!label) return undefined;
  const rest = text.slice(label[0].length).trim();
  return rest === "" || /^\d/.test(rest) ? { rest } : undefined;
}

export type AnswerEntry = { number: number; letters: string[] };

/** "1. B 2) D, A" -> one entry per number. Null unless the whole text is entries. */
export function answerEntries(text: string): AnswerEntry[] | null {
  const parts = text.trim().split(/(\d{1,4})\s{0,3}[.):=-]/);
  if (parts.length < 3 || parts[0]!.trim() !== "") return null;
  const entries: AnswerEntry[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const value = parts[i + 1]!.trim().replace(/[,;]$/, "");
    const letters = value.length <= 40 ? parseLetters(value) : null;
    if (!letters) return null;
    entries.push({ number: Number(parts[i]), letters });
  }
  return entries;
}

/** The text after `Explanation:`. */
export function explanationLine(line: string): string | undefined {
  const text = line.trim();
  const label = /^explanation\s{0,3}[:：]/i.exec(text.slice(0, 20));
  return label ? text.slice(label[0].length).trim() : undefined;
}

/**
 * An answer line set apart from what surrounds it. One that cannot be read counts only with a
 * capital label: "answer: 5" is more likely the rest of a wrapped sentence.
 */
export function endsAnswerBlock(line: string): boolean {
  const answer = answerLine(line);
  return answer !== undefined && (answer.letters !== null || /^[A-Z]/.test(line.trim()));
}

/**
 * A line that must never be glued onto the choice or sentence above it. A bare "Answers:" is not
 * one: it can also introduce the choices.
 */
export function startsAnswerBlock(line: string): boolean {
  return (
    endsAnswerBlock(line) ||
    Boolean(answerListHeader(line)?.rest) ||
    explanationLine(line) !== undefined
  );
}
