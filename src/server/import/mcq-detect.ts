import {
  CHOICE_PREFIX,
  answerEntries,
  answerLine,
  answerListHeader,
  choiceLetter,
  endsAnswerBlock,
  explanationLine,
  parseLetters,
  startsAnswerBlock,
  type Answer,
  type AnswerEntry,
} from "@/server/extract/quiz-lines";
import type { Block, ExtractAnchor, ExtractResult, TextRun, Warning } from "@/server/extract/types";

/**
 * Turns extractor blocks into a draft of multiple-choice questions. Pure and deterministic.
 * Ported from the legacy Python importer, with stricter handling of bold: a correct answer is
 * only ever proposed from clear signals (a fully bold option, an `Answer: B` line or an answer list
 * at the end), and anything else, two signals that disagree included, is flagged for the owner.
 */

// Regex fallbacks for manual numbering/lettering (same as the legacy importer).
export const QUESTION_PREFIX = /^(question\s*\d+|q\s*\d+|\d+[.)])\s+/i;

export type AnswerStatus =
  /** One option is marked, by bold or an answer line, and nothing disagrees: a confident key. */
  | "resolved"
  /** Two or more options are marked. Bold alone is only probably multi-answer. */
  | "multi_proposed"
  /** Nothing marks an answer. Never guessed. */
  | "unresolved"
  /** A partly bold option, or marks that cannot be trusted: no key is proposed. */
  | "ambiguous";

export type DraftOption = { text: string; isCorrect: boolean; anchor: ExtractAnchor };

export type DraftQuestion = {
  prompt: string;
  /** The stem as written, when a leading number was removed from `prompt`. */
  originalPrompt?: string;
  options: DraftOption[];
  suggestedType: "mcq_single" | "mcq_multi";
  answerStatus: AnswerStatus;
  anchor: ExtractAnchor;
  /** The text of an `Explanation:` line. */
  explanation?: string;
  warnings: Warning[];
};

export type McqDraft = {
  /** Text before the first question (titles, instructions). Kept, not a warning. */
  preamble: Block[];
  questions: DraftQuestion[];
  /** Problems not tied to one question, e.g. an option before any question. */
  warnings: Warning[];
};

type Kind = "question" | "option" | "other";

/** Text plus a per-character bold flag, so prefixes can be stripped without losing bold info. */
type Styled = { text: string; bold: boolean[] };

function styledFrom(block: Block): Styled {
  if (!block.runs || block.runs.length === 0) {
    return { text: block.text, bold: Array.from(block.text, () => false) };
  }
  let text = "";
  const bold: boolean[] = [];
  for (const run of block.runs) {
    for (const ch of run.text) {
      text += ch;
      bold.push(Boolean(run.bold));
    }
  }
  return { text, bold };
}

function trimStyled(s: Styled): Styled {
  const chars = Array.from(s.text);
  let start = 0;
  let end = chars.length;
  while (start < end && /\s/.test(chars[start]!)) start++;
  while (end > start && /\s/.test(chars[end - 1]!)) end--;
  return { text: chars.slice(start, end).join(""), bold: s.bold.slice(start, end) };
}

function stripPrefix(s: Styled, pattern: RegExp): Styled {
  const match = pattern.exec(s.text);
  if (!match) return s;
  const removed = Array.from(match[0]).length;
  return trimStyled({
    text: Array.from(s.text).slice(removed).join(""),
    bold: s.bold.slice(removed),
  });
}

function append(a: Styled, b: Styled): Styled {
  return { text: `${a.text} ${b.text}`, bold: [...a.bold, false, ...b.bold] };
}

type Coverage = "none" | "partial" | "full";

/** Whitespace is ignored: only visible characters decide whether an option is bold. */
function boldCoverage(s: Styled): Coverage {
  let visible = 0;
  let bold = 0;
  Array.from(s.text).forEach((ch, i) => {
    if (/\s/.test(ch)) return;
    visible++;
    if (s.bold[i]) bold++;
  });
  if (visible === 0 || bold === 0) return "none";
  return bold === visible ? "full" : "partial";
}

function classify(block: Block, text: string): { kind: Kind; styled: Styled } {
  const styled = trimStyled(styledFrom(block));
  const level = block.listLevel;
  if (level === 0) return { kind: "question", styled };
  if (level === 1) return { kind: "option", styled };
  if (QUESTION_PREFIX.test(text))
    return { kind: "question", styled: stripPrefix(styled, QUESTION_PREFIX) };
  if (CHOICE_PREFIX.test(text))
    return { kind: "option", styled: stripPrefix(styled, CHOICE_PREFIX) };
  return { kind: "other", styled };
}

type OpenOption = {
  styled: Styled;
  anchor: ExtractAnchor;
  index: number;
  /** The letter typed before the option, when there is one. */
  letter?: string;
};
type OpenQuestion = {
  stem: Styled;
  stemRaw: string;
  /** The stem exactly as typed (before a leading number was stripped), wrapped lines included. */
  original: string;
  anchor: ExtractAnchor;
  firstIndex: number;
  options: OpenOption[];
  /** One per answer line or list entry. */
  answers: Answer[];
  explanation?: string;
};

function anchorIndex(anchor: ExtractAnchor): number | undefined {
  if (anchor.type === "docx_paragraph") return anchor.index;
  if (anchor.type === "pdf_page" || anchor.type === "slide") return anchor.index;
  return anchor.type === "line" ? anchor.line : undefined;
}

/** A block holding its answer line after a line break is taken apart at those lines. */
function splitAnswerLines(block: Block): Block[] {
  if (block.kind === "code" || block.kind === "table" || !block.text.includes("\n")) return [block];
  if (!block.text.split("\n").some((line) => startsAnswerBlock(line))) return [block];

  const lines: TextRun[][] = [[]];
  for (const run of block.runs?.length ? block.runs : [{ text: block.text }]) {
    run.text.split("\n").forEach((text, i) => {
      if (i > 0) lines.push([]);
      if (text) lines[lines.length - 1]!.push({ ...run, text });
    });
  }
  const pieces: TextRun[][] = [];
  let previous = "";
  for (const runs of lines) {
    const text = runs.map((r) => r.text).join("");
    if (text.trim() === "") continue;
    const last = pieces[pieces.length - 1];
    if (!last || startsAnswerBlock(text) || endsAnswerBlock(previous) || choiceLetter(text)) {
      pieces.push([...runs]);
    } else {
      last.push({ text: " " }, ...runs);
    }
    previous = text;
  }
  return pieces.map((runs, i) => {
    const piece: Block = { ...block, text: runs.map((r) => r.text).join(""), runs };
    if (i > 0) {
      delete piece.listLevel;
      piece.kind = "paragraph";
    }
    return piece;
  });
}

type Classified = { block: Block; text: string; kind: Kind; styled: Styled; letter?: string };

/** Bullet-only lists make every bullet a "question"; one with a "?" or a number really is one. */
const looksLikeQuestion = (text: string) => text.includes("?") || QUESTION_PREFIX.test(text);

/**
 * "A." also starts ordinary sentences ("A) " and "(A)" do not). A typed "A." is a choice only when
 * the next choice of the same question is another letter.
 */
function dropLoneChoiceA(items: Classified[]): void {
  for (const [i, item] of items.entries()) {
    if (item.kind !== "option" || item.block.listLevel !== undefined || !/^a\./i.test(item.text)) {
      continue;
    }
    let choice = false;
    for (let j = i + 1; j < items.length; j++) {
      const next = items[j]!;
      if (next.kind === "question") break;
      if (next.kind === "option") {
        choice = next.letter !== "A";
        break;
      }
    }
    if (!choice) {
      item.kind = "other";
      item.styled = trimStyled(styledFrom(item.block));
    }
  }
}

type ListEntries = { entries: AnswerEntry[]; unreadable: boolean; anchor: ExtractAnchor };

/**
 * An answer list ("Answers: 1. B 2. D", or a heading and one entry per line) after the last
 * question. Returns where it starts, so its lines never become part of a question.
 */
function findAnswerList(items: Classified[]): (ListEntries & { start: number }) | undefined {
  for (let start = items.length - 1; start > 0; start--) {
    const header = answerListHeader(items[start]!.text);
    if (!header) continue;
    // A list follows the questions; "Answers:" right under a question introduces its choices.
    const first = items.findIndex((item) => item.kind === "question");
    if (first < 0 || first >= start - 1) return undefined;
    const above = items[start - 1]!;
    if (above.kind === "question" && looksLikeQuestion(above.text)) return undefined;

    const entries: AnswerEntry[] = [];
    let unreadable = false;
    if (header.rest) {
      const inline = answerEntries(header.rest);
      if (inline) entries.push(...inline);
      else unreadable = true;
    }
    for (const item of items.slice(start + 1)) {
      const typed = answerEntries(item.text);
      // A numbered list in Word or Markdown has lost its numbers: the entries count on.
      const letters = !typed && item.block.listLevel !== undefined && parseLetters(item.text);
      if (typed) entries.push(...typed);
      else if (letters)
        entries.push({ number: (entries[entries.length - 1]?.number ?? 0) + 1, letters });
      else {
        unreadable = true;
        break;
      }
    }
    // A bare "Answers" heading with no entries under it is just a heading.
    if (entries.length === 0 && !header.rest) return undefined;
    return { start, entries, unreadable, anchor: items[start]!.block.anchor };
  }
  return undefined;
}

const TYPED_NUMBER = /^(?:(?:question|q)\s{0,3}(\d{1,4})|(\d{1,4})[.)]\s)/i;

const sameLetters = (a: string[], b: string[]) =>
  a.length === b.length && a.every((letter) => b.includes(letter));

/**
 * Gives each question the letters the answer list holds for it. Questions are matched by their
 * typed number; numbers that were Word or Markdown list numbering are only trusted when the list
 * counts 1 to n for exactly n questions.
 */
function applyAnswerList(
  questions: OpenQuestion[],
  list: ListEntries,
  warnings: Warning[],
): Set<OpenQuestion> {
  const typed = questions.map((q) => {
    const match = TYPED_NUMBER.exec(q.original);
    return match ? Number(match[1] ?? match[2]) : undefined;
  });
  const listed = new Set(list.entries.map((e) => e.number));
  const inOrder =
    listed.size === questions.length &&
    questions.every((_, i) => listed.has(i + 1) && (typed[i] === undefined || typed[i] === i + 1));
  const allTyped = typed.every((n) => n !== undefined);

  const matched = new Set<OpenQuestion>();
  const unused: number[] = [];
  for (const entry of list.entries) {
    const found = questions.filter((_, i) =>
      inOrder ? i + 1 === entry.number : allTyped && typed[i] === entry.number,
    );
    // Two questions with one number (sections that start again at 1) cannot be told apart.
    if (found.length !== 1) unused.push(entry.number);
    else {
      found[0]!.answers.push({ letters: entry.letters });
      matched.add(found[0]!);
    }
  }
  if (list.unreadable || unused.length > 0) {
    warnings.push({
      code: "answer_list_problem",
      message: list.unreadable
        ? "Part of the answer list could not be read. Check the answers."
        : `The answer list could not be matched to a question for number ${[...new Set(unused)].slice(0, 10).join(", ")}. Check the answers.`,
      anchor: list.anchor,
    });
  }
  return matched;
}

type Decision = { correct: boolean[]; problem?: string };

const sameWords = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** Which options the answer lines name. They must agree with each other and with any bold. */
function fromAnswerLines(q: OpenQuestion, coverage: Coverage[]): Decision {
  const none = q.options.map(() => false);
  const refuse = (problem: string) => ({ correct: none, problem });

  const read = q.answers.flatMap((a) => (a.letters ? [a.letters] : []));
  if (read.length < q.answers.length) {
    return refuse("The answer line could not be read, so no answer was chosen.");
  }
  const wanted = read[0]!;
  if (!read.every((other) => sameLetters(other, wanted))) {
    return refuse("The answers given for this question disagree, so no answer was chosen.");
  }
  // Word and Markdown list letters are not part of the text: those options are A, B, C in order.
  const letters = q.options.map((o, i) => o.letter ?? String.fromCharCode(65 + i));
  const correct = letters.map((letter) => wanted.includes(letter));
  for (const letter of wanted) {
    const count = letters.filter((l) => l === letter).length;
    if (count === 0) {
      return refuse(`The answer given is ${letter}, but there is no choice ${letter}.`);
    }
    if (count > 1) {
      return refuse(`Two choices are lettered ${letter}, so no answer was chosen.`);
    }
  }
  // "Answer: B) 0" counts only when "0" is what choice B says.
  for (const { said } of q.answers) {
    const named = q.options[letters.indexOf(wanted[0]!)]!.styled.text;
    if (said !== undefined && sameWords(said) !== sameWords(named)) {
      return refuse(
        "The letter and the text in the answer line disagree, so no answer was chosen.",
      );
    }
  }
  const bold = coverage.map((c) => c === "full");
  if (bold.some(Boolean) && bold.some((isBold, i) => isBold !== correct[i])) {
    return refuse("The bold option and the answer given disagree, so no answer was chosen.");
  }
  return { correct };
}

export function detectMcqs(extract: ExtractResult): McqDraft {
  const preamble: Block[] = [];
  const warnings: Warning[] = [];
  const open: OpenQuestion[] = [];
  let current: OpenQuestion | undefined;
  let last: "question" | "option" | "none" = "none";

  const items: Classified[] = [];
  for (const block of extract.blocks.flatMap(splitAnswerLines)) {
    const text = block.text.trim();
    if (text === "") continue;
    const { kind, styled } =
      block.kind === "code" || block.kind === "heading"
        ? { kind: "other" as const, styled: trimStyled(styledFrom(block)) }
        : classify(block, text);
    const letter = kind === "option" ? choiceLetter(text) : undefined;
    items.push({ block, text, kind, styled, ...(letter ? { letter } : {}) });
  }
  const list = findAnswerList(items);
  if (list) items.length = list.start;
  dropLoneChoiceA(items);

  /** The question whose answer or explanation line was just read; it takes no more text. */
  let closed: OpenQuestion | undefined;
  let awaitingExplanation = false;

  for (const { block, text, styled, letter, kind: found } of items) {
    // Headings are section titles: they never become part of a question or option.
    if (block.kind === "heading") {
      if (!current) preamble.push(block);
      last = "none";
      continue;
    }

    if (block.kind !== "code") {
      const answer = answerLine(text);
      const answered = current?.options.length ? current : closed;
      if (answer && answered) {
        answered.answers.push(answer);
        closed = answered;
        current = undefined;
        continue;
      }
      const explanation = explanationLine(text);
      const explained = current && current.options.length >= 2 ? current : closed;
      if (explanation !== undefined && explained) {
        explained.explanation = explanation;
        awaitingExplanation = explanation === "";
        closed = explained;
        current = undefined;
        continue;
      }
    }

    let kind = found;

    // Bullet-only lists: a "question" that has no "?" and no numbering, seen while a question
    // is open, is really another option.
    if (kind === "question" && current && !looksLikeQuestion(text)) kind = "option";

    if (kind === "question") {
      current = {
        stem: styled,
        stemRaw: styled.text,
        original: trimStyled(styledFrom(block)).text,
        anchor: block.anchor,
        firstIndex: anchorIndex(block.anchor) ?? 0,
        options: [],
        answers: [],
      };
      open.push(current);
      last = "question";
      closed = undefined;
      awaitingExplanation = false;
    } else if (kind === "option") {
      closed = undefined;
      awaitingExplanation = false;
      if (!current) {
        warnings.push({
          code: "option_without_question",
          message: `Option without a question: ${styled.text.slice(0, 40)}`,
          anchor: block.anchor,
        });
        continue;
      }
      const typed = letter ?? choiceLetter(text);
      current.options.push({
        styled,
        anchor: block.anchor,
        index: anchorIndex(block.anchor) ?? 0,
        ...(typed ? { letter: typed } : {}),
      });
      last = "option";
    } else {
      if (!current) {
        if (closed && awaitingExplanation) {
          closed.explanation = text;
          awaitingExplanation = false;
        } else if (!closed) preamble.push(block);
        continue;
      }
      // In Markdown the extractor has already joined wrapped lines into their list item, so a
      // separate paragraph is notes after the question, not more of it.
      // A slide's paragraphs and speaker notes are likewise separate blocks.
      if (block.anchor.type === "line" || block.anchor.type === "slide") {
        current = undefined;
        last = "none";
        continue;
      }
      // A line that starts neither a question nor an option wraps the previous item.
      const lastOption = current.options[current.options.length - 1];
      if (last === "option" && lastOption) lastOption.styled = append(lastOption.styled, styled);
      else {
        current.stem = append(current.stem, styled);
        current.original = `${current.original} ${styled.text}`;
      }
    }
  }

  const matched = list ? applyAnswerList(open, list, warnings) : undefined;

  const imageWarnings = extract.warnings.filter((w) => w.code === "image_dependency");

  const questions = open.map((q, i): DraftQuestion => {
    const nextFirst = open[i + 1]?.firstIndex ?? Number.POSITIVE_INFINITY;
    const own: Warning[] = [];

    // "A) x" typed inside a list item keeps its letter in the text; once an answer line has used
    // the letters, they would only mislead a student who sees the options in another order.
    if (q.answers.length > 0 && q.options.every((o) => o.letter)) {
      for (const o of q.options) o.styled = stripPrefix(o.styled, CHOICE_PREFIX);
    }

    const coverage = q.options.map((o) => boldCoverage(o.styled));
    const full = coverage.filter((c) => c === "full").length;
    const partial = coverage.filter((c) => c === "partial").length;

    const named = q.answers.length > 0 ? fromAnswerLines(q, coverage) : undefined;
    const correct = named?.correct ?? coverage.map((c) => c === "full");
    const marked = correct.filter(Boolean).length;

    let answerStatus: AnswerStatus;
    if (partial > 0 || named?.problem) answerStatus = "ambiguous";
    else if (marked === 0) answerStatus = "unresolved";
    else if (marked === 1) answerStatus = "resolved";
    else answerStatus = "multi_proposed";

    if (q.options.length < 2) {
      own.push({
        code: "too_few_options",
        message: "This question has fewer than 2 options.",
        anchor: q.anchor,
      });
    }
    if (partial > 0) {
      own.push({
        code: "partial_bold",
        message:
          "Only part of an option is bold, so no answer was chosen. Pick the correct option.",
        anchor: q.anchor,
      });
    }
    if (answerStatus === "unresolved") {
      own.push({
        code: "no_bold_answer",
        message: "No option is bold, so the correct answer is unresolved.",
        anchor: q.anchor,
      });
    }
    if (named?.problem && partial === 0) {
      own.push({ code: "answer_line_problem", message: named.problem, anchor: q.anchor });
    }
    if (matched && !matched.has(q) && q.answers.length === 0 && full === 0) {
      own.push({
        code: "no_listed_answer",
        message: "The answer list gives no answer that could be matched to this question.",
        anchor: q.anchor,
      });
    }
    if (answerStatus === "multi_proposed" && !named) {
      own.push({
        code: "multiple_bold_answers",
        message:
          "More than one option is bold. This may be a multiple-answer question; confirm it.",
        anchor: q.anchor,
      });
    }
    if (boldCoverage(q.stem) !== "none") {
      own.push({
        code: "bold_in_stem",
        message:
          "The question text contains bold formatting; check that it is not an answer marker.",
        anchor: q.anchor,
      });
    }
    for (const w of imageWarnings) {
      const index = w.anchor ? anchorIndex(w.anchor) : undefined;
      if (index !== undefined && index >= q.firstIndex && index < nextFirst) own.push(w);
    }

    const confident = answerStatus === "resolved" || answerStatus === "multi_proposed";
    return {
      prompt: q.stem.text,
      ...(q.original !== q.stem.text ? { originalPrompt: q.original } : {}),
      options: q.options.map((o, j) => ({
        text: o.styled.text,
        isCorrect: confident && correct[j]!,
        anchor: o.anchor,
      })),
      suggestedType: answerStatus === "multi_proposed" ? "mcq_multi" : "mcq_single",
      answerStatus,
      anchor: q.anchor,
      ...(q.explanation ? { explanation: q.explanation } : {}),
      warnings: own,
    };
  });

  return { preamble, questions, warnings };
}
