import { describe, expect, it } from "vitest";
import {
  backspace,
  closeBrace,
  indent,
  indentUnit,
  newline,
  outdent,
  toggleComment,
  type Edit,
  type Selection,
} from "./code-edit";

/** `|` marks the caret, or both ends of the selection. */
function parse(marked: string): { text: string; selection: Selection } {
  const [a, b, c] = marked.split("|");
  return c === undefined
    ? { text: a! + b!, selection: { start: a!.length, end: a!.length } }
    : { text: a! + b! + c, selection: { start: a!.length, end: a!.length + b!.length } };
}
function apply(marked: string, edit: (text: string, selection: Selection) => Edit | null) {
  const { text, selection } = parse(marked);
  const e = edit(text, selection);
  if (!e) return null;
  const out = text.slice(0, e.from) + e.insert + text.slice(e.to);
  return e.start === e.end
    ? `${out.slice(0, e.start)}|${out.slice(e.start)}`
    : `${out.slice(0, e.start)}|${out.slice(e.start, e.end)}|${out.slice(e.end)}`;
}

describe("indentUnit", () => {
  it("follows the code that is there, and is four spaces otherwise", () => {
    expect(indentUnit("x = 1")).toBe("    ");
    expect(indentUnit("if (a) {\n  b();\n}")).toBe("  ");
    expect(indentUnit("if a:\n\tb()")).toBe("\t");
    expect(indentUnit("if a:\n      b()")).toBe("    ");
  });
});

describe("indent and outdent", () => {
  it("goes to the next indent stop at the caret", () => {
    expect(apply("|x", indent)).toBe("    |x");
    expect(apply(" |x", indent)).toBe("    |x");
  });
  it("moves every selected line, but not blank ones or one only reached at its start", () => {
    expect(apply("|a\n\nb\n|c", indent)).toBe("    |a\n\n    b\n|c");
    expect(apply("    |a\n    b|", outdent)).toBe("|a\nb|");
  });
  it("takes away what there is, and nothing at the margin", () => {
    expect(apply("  x|", outdent)).toBe("x|");
    expect(apply("x|", outdent)).toBeNull();
  });
  it("keeps the caret on its line when the indent before it goes", () => {
    expect(apply("a\n  |    b", outdent)).toBe("a\n|  b");
  });
});

describe("newline", () => {
  const py = (t: string, s: Selection) => newline(t, s, "python");
  const c = (t: string, s: Selection) => newline(t, s, "c");
  it("keeps the indent and goes deeper after a block opens", () => {
    expect(apply("def f():|", py)).toBe("def f():\n    |");
    expect(apply("def f():  # why|", py)).toBe("def f():  # why\n    |");
    expect(apply("    x = 1|", py)).toBe("    x = 1\n    |");
    expect(apply("if (x) {|", c)).toBe("if (x) {\n    |");
  });
  it("does not treat a colon as a block outside Python", () => {
    expect(apply("case 1:|", c)).toBe("case 1:\n|");
  });
  it("puts the closing bracket on its own line", () => {
    expect(apply("int main(void) {|}", c)).toBe("int main(void) {\n    |\n}");
  });
});

describe("backspace and closing braces", () => {
  it("removes one level inside the indent only", () => {
    expect(apply("        |x", backspace)).toBe("    |x");
    expect(apply("      |x", backspace)).toBe("    |x");
    expect(apply("    x|", backspace)).toBeNull();
    expect(apply("|x", backspace)).toBeNull();
    expect(apply("|    |x", backspace)).toBeNull();
  });
  it("moves a brace back on a blank line only", () => {
    const brace = (t: string, s: Selection) => closeBrace(t, s, "}");
    expect(apply("{\n    a;\n    |", brace)).toBe("{\n    a;\n}|");
    expect(apply("{ a; |", brace)).toBeNull();
    expect(apply("|", brace)).toBeNull();
  });
});

describe("toggleComment", () => {
  const py = (t: string, s: Selection) => toggleComment(t, s, "python");
  it("adds and removes, at the shallowest indent", () => {
    expect(apply("|if a:\n    b|", py)).toBe("# |if a:\n#     b|");
    expect(apply("# if a:\n#     b|", py)).toBe("# if a:\n    b|");
    expect(apply("|# if a:\n#     b|", py)).toBe("|if a:\n    b|");
  });
  it("uses // elsewhere and leaves a blank line alone", () => {
    expect(apply("  x;|", (t, s) => toggleComment(t, s, "c"))).toBe("  // x;|");
    expect(apply("|", py)).toBe("|");
  });
});
