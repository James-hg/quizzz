import { describe, expect, it } from "vitest";
import { extractMarkdown, extractPlainText, inlineRuns } from "./text";

const signal = new AbortController().signal;
const md = (text: string) => extractMarkdown(text.split("\n"), signal);

describe("inline Markdown", () => {
  it("turns markup into plain text with bold, italic and code runs", () => {
    expect(inlineRuns("Use **range(n)** or `len(xs)`, *not* a loop.")).toEqual([
      { text: "Use " },
      { text: "range(n)", bold: true },
      { text: " or " },
      { text: "len(xs)", code: true },
      { text: ", " },
      { text: "not", italic: true },
      { text: " a loop." },
    ]);
  });
  it("keeps link text and address, image alt text, and escaped characters", () => {
    const text = (s: string) =>
      inlineRuns(s)
        .map((r) => r.text)
        .join("");
    expect(text("See [the docs](https://docs.python.org).")).toBe(
      "See the docs (https://docs.python.org).",
    );
    expect(text("![a stack of plates](img.png)")).toBe("[image: a stack of plates]");
    expect(text("2 \\* 3 is not **bold**")).toBe("2 * 3 is not bold");
  });
  it("leaves raw HTML as literal text, never markup", () => {
    const runs = inlineRuns('<script>alert(1)</script> <img src=x onerror="alert(2)">');
    expect(runs).toEqual([{ text: '<script>alert(1)</script> <img src=x onerror="alert(2)">' }]);
  });
});

describe("Markdown blocks", () => {
  const doc = [
    "# Loops", //  1
    "", //  2
    "A **for** loop repeats", //  3
    "once per item.", //  4
    "", //  5
    "## Range", //  6
    "", //  7
    "```python", //  8
    "for i in range(3):", //  9
    "    print(i)", // 10
    "```", // 11
    "", // 12
    "- stops *before* the end", // 13
    "  - nested detail", // 14
    "", // 15
    "| call | gives |", // 16
    "| --- | --- |", // 17
    "| range(3) | 0 1 2 |", // 18
  ].join("\n");

  it("anchors every block to its lines and the headings above it", () => {
    const { blocks } = md(doc);
    expect(blocks.map((b) => [b.kind, b.text, b.anchor])).toEqual([
      ["heading", "Loops", { type: "line", line: 1 }],
      [
        "paragraph",
        "A for loop repeats once per item.",
        { type: "line", line: 3, endLine: 4, headingPath: ["Loops"] },
      ],
      ["heading", "Range", { type: "line", line: 6, headingPath: ["Loops"] }],
      [
        "code",
        "for i in range(3):\n    print(i)",
        { type: "line", line: 8, endLine: 11, headingPath: ["Loops", "Range"] },
      ],
      [
        "list_item",
        "stops before the end",
        { type: "line", line: 13, headingPath: ["Loops", "Range"] },
      ],
      ["list_item", "nested detail", { type: "line", line: 14, headingPath: ["Loops", "Range"] }],
      [
        "table",
        "call | gives\nrange(3) | 0 1 2",
        { type: "line", line: 16, endLine: 18, headingPath: ["Loops", "Range"] },
      ],
    ]);
    expect(blocks[3]!.language).toBe("python");
    expect(blocks[4]!.listLevel).toBe(0);
    expect(blocks[5]!.listLevel).toBe(1);
    expect(blocks[1]!.runs).toContainEqual({ text: "for", bold: true });
  });

  it("drops a heading path when a level is skipped or a new section starts", () => {
    const { blocks } = md("# A\n### Deep\ntext\n# B\nmore");
    expect(blocks.map((b) => b.anchor)).toEqual([
      { type: "line", line: 1 },
      { type: "line", line: 2, headingPath: ["A"] },
      { type: "line", line: 3, headingPath: ["A", "Deep"] },
      { type: "line", line: 4 },
      { type: "line", line: 5, headingPath: ["B"] },
    ]);
  });

  it("keeps an unclosed code fence as code to the end, with a warning", () => {
    const result = md("Intro\n\n```js\nconsole.log(1)\nmore");
    expect(result.blocks[1]).toMatchObject({ kind: "code", text: "console.log(1)\nmore" });
    expect(result.warnings[0]!.code).toBe("unclosed_code_block");
  });

  it("treats four-space indented lines as code, and keeps HTML as text", () => {
    const result = md("Text\n\n    x = 1\n    y = 2\n\n<b onclick=x()>hi</b>");
    expect(result.blocks.map((b) => [b.kind, b.text])).toEqual([
      ["paragraph", "Text"],
      ["code", "x = 1\ny = 2"],
      ["paragraph", "<b onclick=x()>hi</b>"],
    ]);
  });

  it("gives numbered questions with bold answers the shape the multiple-choice detector reads", () => {
    const { blocks } = md("1. What does len([]) return?\n   - 1\n   - **0**\n   - None");
    expect(blocks.map((b) => [b.kind, b.listLevel, b.text])).toEqual([
      ["list_item", 0, "What does len([]) return?"],
      ["list_item", 1, "1"],
      ["list_item", 1, "0"],
      ["list_item", 1, "None"],
    ]);
    expect(blocks[2]!.runs).toEqual([{ text: "0", bold: true }]);
  });
});

describe("plain text", () => {
  it("makes paragraphs and list items with line anchors", () => {
    const { blocks } = extractPlainText(
      "Week 1 notes\nabout lists\n\n- append adds to the end\n  - pop removes\n".split("\n"),
      signal,
    );
    expect(blocks.map((b) => [b.kind, b.text, b.anchor, b.listLevel])).toEqual([
      ["paragraph", "Week 1 notes about lists", { type: "line", line: 1, endLine: 2 }, undefined],
      ["list_item", "append adds to the end", { type: "line", line: 4 }, 0],
      ["list_item", "pop removes", { type: "line", line: 5 }, 1],
    ]);
  });
});
