import type { AnswerNotes } from "@/lib/schemas/answer-notes";
import { seededRandom } from "@/lib/seeded-random";

/**
 * The order choices are shown in. Each session item gets its own, so a student who meets a
 * question again cannot answer by place. Grading is by choice id and does not see the order.
 */

type Choice = { id: string; text: string };

/** What the question says around its choices, which may point at one of them by letter or place. */
export type ChoiceContext = {
  options: Choice[];
  prompt: string;
  explanation: string | null;
  answerNotes?: AnswerNotes | null;
};

const TRUE_FALSE = [
  ["false", "true"],
  ["no", "yes"],
];

/** "All of the above", "none of these", "both are correct": a choice about the other choices. */
const ABOUT_OTHERS = [
  /\b(all|none|both|neither|either|any|some|one|two)( one)? of (these|those|them|the (above|below|others?|options|choices|answers|statements|following))\b/i,
  /\b(all|none|both|neither) (the )?above\b/i,
  /\bthe (above|other) (options|choices|answers|statements)\b/i,
  /^\W*(all|none|both|neither)( (options|choices|answers))? (are|is) (correct|true|right|false|wrong)\b/i,
  /\bboth \(?[A-J]\)? and \(?[A-J]\)?(?![\w'’])/,
];

/** A choice that is only letters of other choices: "A and C", "Both A and B", "A, B or C". */
const LETTERS_ONLY =
  /^\s*(([Bb]oth|[Nn]either|[Ee]ither|[Oo]nly) )?\(?[A-J]\)?(\s*(,|&|and|or|nor)\s*(and )?\(?[A-J]\)?)+( only)?[.!]?\s*$/;

/** "Option B", "the answer is C", "the second choice": a choice named by letter or place. */
const BY_LETTER =
  /\b([Oo]ptions?|[Cc]hoices?|[Aa]nswers?)(\s+(is|are)|\s*[:=])?\s*\(?[A-J]\)?(?![\w'’])/;
/**
 * A letter said to be right or wrong: "B is correct because…", "(C) isn't right", "A and C are
 * wrong". Only capitals count as letters.
 */
const LETTER_IS =
  /\b[A-J]\)?\s+(is|are|isn['’]t|aren['’]t|was|were|would be)\s+((not|also|only|actually|the|a) )*(correct|right|wrong|incorrect|answer)\b/;
/** The same said the other way round: "correct: B", "the wrong one is D". */
const IS_LETTER =
  /\b([Cc]orrect|[Rr]ight|[Ww]rong|[Ii]ncorrect)( ones?)?(\s+(is|are)|\s*[:=])\s*\(?[A-J]\)?(?![\w'’])/;

/** Whether a text speaks of a choice by the letter it has in the written order. */
export function statesChoiceLetter(text: string): boolean {
  return BY_LETTER.test(text) || LETTER_IS.test(text) || IS_LETTER.test(text);
}

const BY_PLACE =
  /\b(first|second|third|fourth|fifth|sixth|last|former|latter|next)( (two|three))? (options?|choices?|answers?)\b/i;

/** Whether shuffling would break what the question says, so the written order is kept. */
export function keepsWrittenOrder(question: ChoiceContext): boolean {
  const { options, prompt, explanation, answerNotes } = question;
  const words = options
    .map((o) => o.text.trim().toLowerCase().replace(/[.!]$/, ""))
    .sort()
    .join();
  if (TRUE_FALSE.some((pair) => words === pair.join())) return true;
  const texts = options.map((o) => o.text);
  if (texts.some((t) => LETTERS_ONLY.test(t) || ABOUT_OTHERS.some((p) => p.test(t)))) return true;
  const said = [prompt, explanation ?? "", ...texts, ...Object.values(answerNotes?.choices ?? {})];
  return said.some((t) => statesChoiceLetter(t) || BY_PLACE.test(t));
}

/** The choices as a session item shows them: the same seed always gives the same order. */
export function shownOptions(question: ChoiceContext, seed: string): Choice[] {
  const result = question.options.map((o) => ({ id: o.id, text: o.text }));
  if (keepsWrittenOrder(question)) return result;
  const random = seededRandom(`choices:${seed}`);
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}
