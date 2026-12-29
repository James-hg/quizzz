// Generates the fixtures for quizzes that mark answers with `Answer: B` or an answer list, one set
// per format. Original content. Run: npm run fixtures:answers
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AlignmentType, Document, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import { buildPdf, column } from "../src/test/pdf";

const OUT = join(process.cwd(), "fixtures", "answer-lines");

/** A line of a quiz; `**...**` around the whole line makes it bold. */
type Line = string;

const styles: Record<string, Line[]> = {
  // Every way of writing choices and answer lines.
  "answer-lines": [
    "1. What does len([]) return?",
    "A) 1",
    "B) 0",
    "C) None",
    "Answer: B",
    "Explanation: An empty list has no items.",
    "2. Which keyword defines a function in Python?",
    "A. def",
    "B. func",
    "Ans: A",
    "3. Which of these are Python number types?",
    "(A) int",
    "(B) str",
    "(C) float",
    "Correct answer: A, C",
    "4. Which symbol starts a Python comment?",
    "a) //",
    "b) #",
    "Answer: b",
  ],
  // The answers are listed once, at the end.
  "answer-list": [
    "1. What does len([]) return?",
    "A) 1",
    "B) 0",
    "2. Which symbol starts a Python comment?",
    "A) //",
    "B) --",
    "C) /*",
    "D) #",
    "Answers: 1. B 2. D",
  ],
  // Nothing here may be guessed, except the last question, where both marks agree.
  "answer-disagrees": [
    "1. Which type is immutable?",
    "**A) list**",
    "B) tuple",
    "Answer: B",
    "2. Which operator is floor division?",
    "A) /",
    "B) //",
    "Answer: E",
    "3. Which loop always runs at least once?",
    "A) for",
    "B) do-while",
    "Answer: the second one",
    "4. Which keyword ends a loop early?",
    "A) continue",
    "**B) break**",
    "Answer: B",
  ],
};

const isBold = (line: Line) => line.startsWith("**") && line.endsWith("**");
const textOf = (line: Line) => (isBold(line) ? line.slice(2, -2) : line);

const paragraph = (line: Line) =>
  new Paragraph({ children: [new TextRun({ text: textOf(line), bold: isBold(line) })] });

const listed = (text: string, level: number) =>
  new Paragraph({ numbering: { reference: "quiz", level }, children: [new TextRun(text)] });

const docx: Record<string, Paragraph[]> = {
  ...Object.fromEntries(
    Object.entries(styles).map(([name, lines]) => [name, lines.map(paragraph)]),
  ),
  // Word's own numbering and lettering: the letters are not part of the text.
  "word-lists": [
    listed("What does len([]) return?", 0),
    listed("1", 1),
    listed("0", 1),
    paragraph("Answer: B"),
    paragraph("Explanation: An empty list has no items."),
    listed("Which keyword defines a function in Python?", 0),
    listed("def", 1),
    listed("func", 1),
    paragraph("Answer: A"),
  ],
  // One paragraph per question, its lines separated with Shift+Enter.
  "line-breaks": [
    paragraph("1. What does len([]) return?"),
    new Paragraph({
      children: ["A) 1", "B) 0", "Answer: B"].map(
        (text, i) => new TextRun({ text, ...(i > 0 ? { break: 1 } : {}) }),
      ),
    }),
  ],
};

// Markdown as people type it: no blank lines inside a question.
const markdown: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(styles).map(([name, lines]) => [
      name,
      lines.join("\n").replace(/\n(?=\d\. )/g, "\n\n") + "\n",
    ]),
  ),
  "bullet-choices": `1. What does len([]) return?
   - A) 1
   - B) 0
Answer: B

2. Which keyword defines a function in Python?
   - def
   - func

**Answer: A**

## Answers

1. B
2. A
`,
};

const numbering = {
  config: [
    {
      reference: "quiz",
      levels: [
        { level: 0, format: LevelFormat.DECIMAL, text: "%1.", alignment: AlignmentType.START },
        { level: 1, format: LevelFormat.UPPER_LETTER, text: "%2.", alignment: AlignmentType.START },
      ],
    },
  ],
};

mkdirSync(OUT, { recursive: true });
for (const [name, children] of Object.entries(docx)) {
  const doc = new Document({
    creator: "quizzz fixtures",
    title: name,
    numbering,
    sections: [{ children }],
  });
  writeFileSync(join(OUT, `${name}.docx`), await Packer.toBuffer(doc));
}
for (const [name, lines] of Object.entries(styles)) {
  const texts = column(lines.map((l) => ({ text: textOf(l), bold: isBold(l) })));
  writeFileSync(join(OUT, `${name}.pdf`), buildPdf([{ texts }]));
}
for (const [name, text] of Object.entries(markdown)) {
  writeFileSync(join(OUT, `${name}.md`), text);
}
console.log(`wrote fixtures/answer-lines/`);
