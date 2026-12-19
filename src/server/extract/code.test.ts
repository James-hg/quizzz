import { describe, expect, it } from "vitest";
import { extractSource, LONG_UNIT } from "./code";

const signal = new AbortController().signal;
/** Each block as [first line, last line, its first line of text]. */
const pieces = (source: string, language: string) =>
  extractSource(source.split("\n"), language, signal).blocks.map((b) => [
    b.anchor.type === "line" ? b.anchor.line : 0,
    b.anchor.type === "line" ? (b.anchor.endLine ?? b.anchor.line) : 0,
    b.text.split("\n")[0],
  ]);

describe("Python", () => {
  const source = [
    "import math", //  1
    "from typing import List", //  2
    "", //  3
    "LIMIT = 10", //  4
    "", //  5
    "# Sums a list.", //  6
    "def total(xs):", //  7
    '    """Add them up.', //  8
    "", //  9
    'Returns 0 for [] too."""', // 10
    "    s = 0", // 11
    "    for x in xs:", // 12
    "        s += x", // 13
    "    return s", // 14
    "", // 15
    "@dataclass", // 16
    "class Point:", // 17
    "    x: int", // 18
    "", // 19
    "print(total([1, 2]))", // 20
  ].join("\n");

  it("makes one piece per function or class, with the comments and decorators above it", () => {
    expect(pieces(source, "python")).toEqual([
      [1, 4, "import math"],
      [6, 14, "# Sums a list."],
      [16, 18, "@dataclass"],
      [20, 20, "print(total([1, 2]))"],
    ]);
  });

  it("keeps the code exactly as written, marked as Python", () => {
    const block = extractSource(source.split("\n"), "python", signal).blocks[1]!;
    expect(block).toMatchObject({ kind: "code", language: "python" });
    expect(block.text).toContain('    """Add them up.\n\nReturns 0 for [] too."""');
  });

  it("splits a long class at its methods", () => {
    const method = (n: number) => [
      `    def m${n}(self):`,
      ...Array.from({ length: 20 }, (_, k) => `        x${k} = ${k}`),
    ];
    const lines = ["class Big:", ...[1, 2, 3, 4, 5].flatMap(method)];
    const result = pieces(lines.join("\n"), "python");
    expect(result.length).toBe(5);
    expect(result[0]).toEqual([1, 22, "class Big:"]);
    expect(result[1]![2]).toBe("    def m2(self):");
    expect(result[4]![1]).toBe(lines.length);
  });
});

describe("brace languages", () => {
  it("splits Java into methods when the class is long, keeping comments with them", () => {
    const method = (n: number) => [
      `    /** Method ${n}. */`,
      `    static int m${n}(int x) {`,
      ...Array.from({ length: 18 }, () => "        x = x + 1; // add one {"),
      "        return x;",
      "    }",
      "",
    ];
    const lines = [
      "import java.util.List;",
      "",
      "public class Big {",
      ...[1, 2, 3, 4].flatMap(method),
      "}",
    ];
    const result = pieces(lines.join("\n"), "java");
    expect(result[0]).toEqual([1, 1, "import java.util.List;"]);
    expect(result[1]![2]).toBe("public class Big {");
    expect(result.slice(2).map((r) => r[2])).toEqual([
      "    /** Method 2. */",
      "    /** Method 3. */",
      "    /** Method 4. */",
    ]);
    expect(result[result.length - 1]![1]).toBe(lines.length);
  });

  it("ignores braces in strings and comments, and groups #include lines", () => {
    const source = [
      "#include <stdio.h>", // 1
      "#include <string.h>", // 2
      "", // 3
      "/* Prints a brace: { */", // 4
      "void show(void) {", // 5
      '    printf("{ not a block\\n");', // 6
      "    char c = '}';", // 7
      "}", // 8
      "", // 9
      "int main(void) {", // 10
      "    show();", // 11
      "    return 0;", // 12
      "}", // 13
    ].join("\n");
    expect(pieces(source, "c")).toEqual([
      [1, 2, "#include <stdio.h>"],
      [4, 8, "/* Prints a brace: { */"],
      [10, 13, "int main(void) {"],
    ]);
  });

  it("handles JavaScript template strings and one-line statements", () => {
    const source = [
      "const PI = 3.14;", // 1
      "let count = 0;", // 2
      "function label(n) {", // 3
      "  return `item {${n}}`;", // 4
      "}", // 5
      "class Box {", // 6
      "  open() { count++; }", // 7
      "}", // 8
    ].join("\n");
    expect(pieces(source, "javascript")).toEqual([
      [1, 2, "const PI = 3.14;"],
      [3, 5, "function label(n) {"],
      [6, 8, "class Box {"],
    ]);
  });
});

describe("any file", () => {
  it("never loses a line: pieces cover the code in order, and long runs are chunked", () => {
    const lines = Array.from({ length: 250 }, (_, k) => `x${k} = ${k}`);
    const blocks = extractSource(lines, "python", signal).blocks;
    expect(blocks.map((b) => b.text).join("\n")).toBe(lines.join("\n"));
    expect(blocks.every((b) => b.text.split("\n").length <= LONG_UNIT)).toBe(true);
  });

  it("still imports code it cannot follow, such as unbalanced braces", () => {
    const blocks = extractSource(
      "int f() {\n  if (x) {\n  return 1;\n".split("\n"),
      "c",
      signal,
    ).blocks;
    expect(blocks.map((b) => b.text).join("\n")).toContain("return 1;");
  });

  it("stops when the time limit aborts it", () => {
    const controller = new AbortController();
    controller.abort(new Error("timeout"));
    expect(() => extractSource(["x = 1"], "python", controller.signal)).toThrow("timeout");
  });
});
