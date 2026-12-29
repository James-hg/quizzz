import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  MAX_ANSWER_LINE,
  answerEntries,
  answerLine,
  answerListHeader,
  choiceLetter,
  explanationLine,
  parseLetters,
  startsAnswerBlock,
} from "@/server/extract/quiz-lines";
import { DEFAULT_LIMITS } from "@/server/extract/limits";
import { runExtraction } from "@/server/extract/registry";
import { extractMarkdown } from "@/server/extract/text";
import { buildPdf, column } from "@/test/pdf";
import { detectorFor } from "./detectors";
import { buildDraftItems } from "./drafts";
import { ensureImportersRegistered } from "./setup";

const DIR = path.join(process.cwd(), "fixtures/answer-lines");

type Payload = {
  prompt: string;
  options: { id: string; text: string }[];
  correctOptionIds: string[];
  explanation?: string;
};

async function importFixture(name: string) {
  ensureImportersRegistered();
  const bytes = await readFile(path.join(DIR, name));
  const extracted = await runExtraction(bytes, { filename: name, mimeType: "" }, DEFAULT_LIMITS);
  const extension = name.split(".")[1]!;
  const found = detectorFor(extension === "md" ? "markdown" : extension)!(extracted);
  const built = buildDraftItems(extracted, found.questions);
  return {
    items: built.items.map((item) => ({
      ...(item.payload as Payload),
      warnings: (item.itemWarnings as { code: string; message: string }[]) ?? [],
      sources: (item.sourceRefs as { ordinal: number }[]).map(
        (ref) => extracted.blocks[ref.ordinal]!.text,
      ),
    })),
    draftWarnings: [...found.warnings, ...built.warnings].map((w) => w.code),
  };
}

const summary = (items: Awaited<ReturnType<typeof importFixture>>["items"]) =>
  items.map((i) => [i.options.map((o) => o.text), i.correctOptionIds]);

const markdown = (text: string) => {
  ensureImportersRegistered();
  const extracted = extractMarkdown(text.split("\n"), new AbortController().signal);
  return detectorFor("markdown")!(extracted);
};

const correctOf = (found: ReturnType<typeof markdown>) =>
  found.questions.map((q) => q.options.filter((o) => o.isCorrect).map((o) => o.text));

const EVERY_STYLE = [
  [["1", "0", "None"], ["b"]],
  [["def", "func"], ["a"]],
  [
    ["int", "str", "float"],
    ["a", "c"],
  ],
  [["//", "#"], ["b"]],
];
const LISTED = [
  [["1", "0"], ["b"]],
  [["//", "--", "/*", "#"], ["d"]],
];

describe("quiz fixtures with answer lines", () => {
  const EXPECTED: Record<string, unknown[]> = {
    "answer-lines.docx": EVERY_STYLE,
    "answer-lines.md": EVERY_STYLE,
    "answer-lines.pdf": EVERY_STYLE,
    "answer-list.docx": LISTED,
    "answer-list.md": LISTED,
    "answer-list.pdf": LISTED,
    "bullet-choices.md": [
      [["1", "0"], ["b"]],
      [["def", "func"], ["a"]],
    ],
    "line-breaks.docx": [[["1", "0"], ["b"]]],
    "word-lists.docx": [
      [["1", "0"], ["b"]],
      [["def", "func"], ["a"]],
    ],
  };
  const DISAGREEING = ["answer-disagrees.docx", "answer-disagrees.md", "answer-disagrees.pdf"];

  it("covers every fixture file", async () => {
    expect((await readdir(DIR)).sort()).toEqual([...Object.keys(EXPECTED), ...DISAGREEING].sort());
  });

  it.each(Object.entries(EXPECTED))("%s is read with its answers", async (name, expected) => {
    const { items, draftWarnings } = await importFixture(name);
    expect(summary(items)).toEqual(expected);
    expect(items.flatMap((i) => i.warnings)).toEqual([]);
    expect(draftWarnings).toEqual([]);
    for (const item of items) {
      expect(item.prompt).not.toMatch(/answer|ans:|explanation/i);
      expect(item.options.map((o) => o.text).join()).not.toMatch(/answer|ans:|explanation/i);
    }
  });

  it.each(["answer-lines.docx", "answer-lines.md", "answer-lines.pdf", "word-lists.docx"])(
    "%s keeps the explanation and links no passage that gives the answer",
    async (name) => {
      const { items } = await importFixture(name);
      expect(items[0]!.explanation).toBe("An empty list has no items.");
      expect(items.flatMap((i) => i.sources).join("\n")).not.toMatch(/answer|ans:|explanation/i);
    },
  );

  it.each(DISAGREEING)("%s guesses nothing and says why", async (name) => {
    const { items } = await importFixture(name);
    expect(items.map((i) => i.correctOptionIds)).toEqual([[], [], [], ["b"]]);
    const reasons = items.map(
      (i) => i.warnings.find((w) => w.code === "answer_line_problem")?.message,
    );
    expect(reasons).toEqual([
      "The bold option and the answer given disagree, so no answer was chosen.",
      "The answer given is E, but there is no choice E.",
      "The answer line could not be read, so no answer was chosen.",
      undefined,
    ]);
    for (const item of items) {
      expect(item.options.map((o) => o.text).join()).not.toMatch(/answer/i);
    }
  });
});

describe("what is not a choice", () => {
  it("leaves a sentence that starts with A. alone", () => {
    const found = markdown(
      "A. Turing wrote about computable numbers.\n\n1. Who is it about?\n\n- Ada\n- Alan\n",
    );
    expect(found.warnings).toEqual([]);
    expect(found.questions).toHaveLength(1);
    expect(found.questions[0]!.options.map((o) => o.text)).toEqual(["Ada", "Alan"]);
  });

  it("tells that sentence from the choices that follow it", () => {
    const found = markdown(
      "1. Read this.\n\nA. Turing wrote it. Who did?\n\nA) Alan\n\nB) Ada\n\nAnswer: A\n",
    );
    expect(found.questions[0]!.options.map((o) => o.text)).not.toContain(
      "Turing wrote it. Who did?",
    );
  });

  it("keeps a wrapped sentence in one paragraph when no B follows", () => {
    const blocks = extractMarkdown(
      ["The first computer program was written by", "A. Lovelace, in 1843."],
      new AbortController().signal,
    ).blocks;
    expect(blocks.map((b) => b.text)).toEqual([
      "The first computer program was written by A. Lovelace, in 1843.",
    ]);
  });

  it("never reads code lines as choices or answers", () => {
    const found = markdown(
      "1. What prints?\n\n```\nA) first\nB) second\nAnswer: A\n```\n\n- A) x\n- B) y\n",
    );
    expect(found.questions.flatMap((q) => q.options).some((o) => o.isCorrect)).toBe(false);
    expect(found.questions.flatMap((q) => q.options).map((o) => o.text)).not.toContain("first");
  });
});

describe("answers that cannot be trusted", () => {
  const quiz = (tail: string) => markdown(`1. Which?\n\n- **x**\n- y\n\n${tail}\n`);

  it("accepts a line that agrees with the bold option", () => {
    expect(correctOf(quiz("Answer: A"))).toEqual([["x"]]);
  });

  it.each([
    ["two lines that differ", "Answer: A\n\nAnswer: B"],
    ["more letters than the bold", "Answer: A, B"],
    ["a list that differs from the bold", "Answers: 1. B"],
  ])("refuses %s", (_name, tail) => {
    expect(correctOf(quiz(tail))).toEqual([[]]);
  });

  it("refuses two choices with one letter", () => {
    const found = markdown("1. Which?\n\nA) x\n\nB) y\n\nB) z\n\nAnswer: B\n");
    expect(correctOf(found)).toEqual([[]]);
  });

  it("does not match a list to sections that number from 1 again", () => {
    const found = markdown(
      "# One\n\n1. Which?\n\n- x\n- y\n\n# Two\n\n1. Which now?\n\n- x\n- y\n\nAnswers: 1. B\n",
    );
    expect(correctOf(found)).toEqual([[], []]);
    expect(found.warnings.map((w) => w.code)).toEqual(["answer_list_problem"]);
  });

  it("does not move answers along when the list and the questions do not count alike", () => {
    const found = markdown("1. Which?\n\n- x\n- y\n\nAnswers: 1. A 2. B\n");
    expect(correctOf(found)).toEqual([[]]);
    expect(found.warnings.map((w) => w.code)).toEqual(["answer_list_problem"]);
    expect(found.questions[0]!.warnings.map((w) => w.code)).toContain("no_listed_answer");
  });

  it("keeps 'Answers:' above the choices as part of the question", () => {
    const found = markdown("1. Which letters are vowels?\nAnswers:\n- a\n- e\n");
    expect(found.questions[0]!.options.map((o) => o.text)).toEqual(["a", "e"]);
  });

  it("keeps an 'Answer:' instruction under the question as part of it", () => {
    const found = markdown("1. Which is it?\nAnswer: choose one.\n- **x**\n- y\n");
    expect(found.questions[0]!.prompt).toContain("choose one");
    expect(correctOf(found)).toEqual([["x"]]);
  });
});

describe("an answer line that repeats the choice", () => {
  const quiz = (line: string) =>
    markdown(`1. What does len([]) return?\n\nA) 1\n\nB) The number 0\n\n${line}\n`);

  it.each([
    "Answer: B) The number 0",
    "Answer: B. the   NUMBER 0",
    "Answer: (B) The number 0",
    "Correct answer: b) The number 0",
  ])("reads %s", (line) => {
    const found = quiz(line);
    expect(correctOf(found)).toEqual([["The number 0"]]);
    expect(found.questions[0]!.warnings).toEqual([]);
  });

  it.each(["Answer: B) 1", "Answer: (A) The number 0"])("refuses %s", (line) => {
    const found = quiz(line);
    expect(correctOf(found)).toEqual([[]]);
    expect(found.questions[0]!.warnings.map((w) => w.message)).toContain(
      "The letter and the text in the answer line disagree, so no answer was chosen.",
    );
  });
});

describe("answer lines without a colon", () => {
  const LINES = ["Ans. B", "Answer B", "Answer b", "Answer - B", "Answer – b", "Correct answer B."];

  it.each(LINES)("reads %s on its own line after the choices", (line) => {
    const found = markdown(`1. Which?\nA) 1\nB) None\n${line}\n`);
    expect(found.questions[0]!.options.map((o) => o.text)).toEqual(["1", "None"]);
    expect(correctOf(found)).toEqual([["None"]]);
  });

  it("keeps it out of the last choice of a PDF", async () => {
    ensureImportersRegistered();
    const bytes = buildPdf([{ texts: column(["1. Which?", "A) 1", "B) None", "Answer B"]) }]);
    const extracted = await runExtraction(
      bytes,
      { filename: "quiz.pdf", mimeType: "" },
      DEFAULT_LIMITS,
    );
    const [question] = detectorFor("pdf")!(extracted).questions;
    expect(question!.options.map((o) => [o.text, o.isCorrect])).toEqual([
      ["1", false],
      ["None", true],
    ]);
  });

  it.each([
    "Answer a few questions",
    "Answer - it depends",
    "Answer a and b below",
    "Ans. B is wrong",
    "answer B",
    "Answer Bee",
  ])("leaves %s as text", (line) => {
    expect(answerLine(line)).toBeUndefined();
    const found = markdown(`1. Which?\nA) 1\nB) None\n${line}\n`);
    expect(found.questions[0]!.options[1]!.text).toBe(`None ${line}`);
    expect(correctOf(found)).toEqual([[]]);
  });
});

describe("hostile lines", () => {
  const readers = [
    answerLine,
    answerListHeader,
    answerEntries,
    choiceLetter,
    explanationLine,
    parseLetters,
    startsAnswerBlock,
  ];

  it.each([
    ["spaces", `Answer:${" ".repeat(500_000)}x`],
    ["commas", `Answer: ${"a,".repeat(250_000)}!`],
    ["digits", `Answers: ${"1".repeat(500_000)}`],
    ["entries", `Answers: ${"1. ".repeat(100_000)}`],
    ["label words", `correct${" ".repeat(500_000)}answer`],
    ["brackets", `${"(".repeat(500_000)}A)`],
    ["dashes", `Answer${" -".repeat(250_000)}B`],
  ])("reads a long line of %s quickly", (_name, line) => {
    const start = performance.now();
    for (const read of readers) read(line);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  it("never treats a very long line as an answer", () => {
    expect(answerLine(`Answer: A${" ".repeat(MAX_ANSWER_LINE)}B`)).toBeUndefined();
  });

  it("reads a long file of lone A lines quickly", () => {
    const start = performance.now();
    markdown(`1. Which?\n${"A) x\n".repeat(20_000)}`);
    expect(performance.now() - start).toBeLessThan(5000);
  });
});
