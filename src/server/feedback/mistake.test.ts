import { describe, expect, it } from "vitest";
import {
  EXERCISE_TYPES,
  QUESTION_TYPES,
  type QuestionType,
  type RevisionLike,
} from "@/lib/exercise-types";
import type { QuestionResponse } from "@/lib/schemas";
import {
  describeMistake,
  limitMistake,
  MAX_SHOWN,
  MISTAKE_KINDS,
  mistakeForAttempt,
  type Mistake,
} from "./mistake";

/** A revision as the editor would save it. */
function revision(type: QuestionType, content: Record<string, unknown>): RevisionLike {
  const definition = EXERCISE_TYPES[type];
  const parsed = definition.contentSchema.parse({ type, prompt: "Q", ...content });
  return definition.toRevision(parsed as never);
}

type Case = [name: string, response: QuestionResponse, expected: Mistake | null];

const run = (question: RevisionLike, cases: Case[]) =>
  it.each(cases)("%s", (_name, response, expected) => {
    expect(describeMistake(question, response)).toEqual(expected);
  });

const options = (...selectedOptionIds: string[]) =>
  ({ kind: "options", selectedOptionIds }) as const;
const text = (value: string) => ({ kind: "text", text: value }) as const;
const blanks = (...values: string[]) => ({ kind: "blanks", values }) as const;
const order = (lineIds: string[], indents = lineIds.map(() => 0)) =>
  ({ kind: "order", lineIds, indents }) as const;
const fix = (code: string, ...selectedLines: number[]) =>
  ({ kind: "code_fix", code, selectedLines }) as const;

const choices = [
  { id: "a", text: "A" },
  { id: "b", text: "B" },
  { id: "c", text: "C" },
  { id: "d", text: "D" },
];

describe("one choice", () => {
  run(revision("mcq_single", { options: choices, correctOptionIds: ["b"] }), [
    ["right", options("b"), null],
    ["wrong", options("c"), { kind: "wrong_choice", optionId: "c" }],
  ]);
});

describe("several choices", () => {
  const several = (wrongOptionIds: string[], missed: number): Mistake => ({
    kind: "wrong_choices",
    several: wrongOptionIds.length + missed > 1,
    wrongOptionIds,
    missed,
  });
  run(revision("mcq_multi", { options: choices, correctOptionIds: ["a", "b"] }), [
    ["right in any order", options("b", "a"), null],
    ["one wrong and one missed", options("a", "c"), several(["c"], 1)],
    ["one missed", options("a"), several([], 1)],
    ["one extra", options("a", "b", "d"), several(["d"], 0)],
    ["nothing right", options("c", "d"), several(["c", "d"], 2)],
  ]);
});

describe("short answer", () => {
  run(revision("short_answer", { accepted: ["List comprehension"], caseSensitive: true }), [
    ["right", text("List comprehension"), null],
    ["right with trailing spaces and a full stop", text("  List   comprehension.  "), null],
    ["capitals", text("list comprehension"), { kind: "capitals_or_spacing", differs: "capitals" }],
    ["spacing", text("Listcomprehension"), { kind: "capitals_or_spacing", differs: "spacing" }],
    ["both", text("listcomprehension"), { kind: "capitals_or_spacing", differs: "both" }],
    ["another answer", text("generator"), null],
    ["empty", text(""), null],
    ["very long", text("x".repeat(100_000)), null],
  ]);

  describe("with alternatives, ignoring capitals", () => {
    run(revision("short_answer", { accepted: ["mutable", "can change"] }), [
      ["capitals are not a mistake", text("MUTABLE"), null],
      [
        "spacing against the second answer",
        text("CanChange"),
        { kind: "capitals_or_spacing", differs: "spacing" },
      ],
    ]);
  });
});

describe("predict output", () => {
  const line = (
    number: number,
    expected: string,
    got: string,
    more: { missing?: number; extra?: number } = {},
  ): Mistake => ({
    kind: "output_line",
    line: number,
    lengthDiffers: Boolean(more.missing || more.extra),
    missing: 0,
    extra: 0,
    ...more,
    expected,
    got,
  });
  const format = (differs: "capitals" | "spacing" | "both", number: number): Mistake => ({
    kind: "capitals_or_spacing",
    differs,
    line: number,
  });
  const length = (missing: number, extra: number): Mistake => ({
    kind: "output_length",
    missing,
    extra,
  });

  run(revision("output_prediction", { accepted: ["Total: 3\nDone"] }), [
    ["right", text("Total: 3\nDone"), null],
    ["right with trailing spaces and lines", text("Total: 3  \r\nDone\n\n"), null],
    ["first line that differs", text("Total: 4\nDone"), line(1, "Total: 3", "Total: 4")],
    ["second line differs", text("Total: 3\nStop"), line(2, "Done", "Stop")],
    ["only capitals", text("Total: 3\ndone"), format("capitals", 2)],
    ["only spacing", text("Total:3\nDone"), format("spacing", 1)],
    ["spacing and capitals on different lines", text("Total:3\nDONE"), format("both", 1)],
    ["a missing line", text("Total: 3"), length(1, 0)],
    ["an extra line", text("Total: 3\nDone\nDone"), length(0, 1)],
    ["an empty answer", text(""), length(2, 0)],
    ["differs and too short", text("3"), line(1, "Total: 3", "3", { missing: 1 })],
  ]);

  describe("with alternatives", () => {
    run(revision("output_prediction", { accepted: ["a\nb\nc", "x\ny\nz"] }), [
      ["compares with the closest one", text("x\ny\nq"), line(3, "z", "q")],
      ["prefers a formatting difference", text("X\nY\nZ"), format("capitals", 1)],
    ]);
  });

  describe("that ignores capitals", () => {
    run(revision("output_prediction", { accepted: ["Yes\nNo"], caseSensitive: false }), [
      ["capitals are not a mistake", text("YES\nno"), null],
      ["but spacing still counts", text("Y es\nno"), format("spacing", 1)],
    ]);
  });

  describe("with exact whitespace", () => {
    run(revision("output_prediction", { accepted: ["a \nb"], exactWhitespace: true }), [
      ["a missing trailing space", text("a\nb"), format("spacing", 1)],
      ["an extra blank line at the end", text("a \nb\n\n"), length(0, 1)],
    ]);
  });

  it("sends only a short piece of very long lines, around the difference", () => {
    const long = revision("output_prediction", { accepted: [`${"a".repeat(5_000)}b`] });
    const mistake = describeMistake(long, text(`${"a".repeat(5_000)}c`));
    if (mistake?.kind !== "output_line") throw new Error("expected a differing line");
    expect(mistake.expected!.length).toBeLessThanOrEqual(MAX_SHOWN + 2);
    expect(mistake.expected!.endsWith("b")).toBe(true);
    expect(mistake.got!.endsWith("c")).toBe(true);
    expect(mistake.got!.startsWith("…")).toBe(true);
  });
});

describe("fill in the blanks", () => {
  const wrong = (...numbers: number[]): Mistake => ({
    kind: "wrong_blanks",
    blanks: numbers,
    total: 3,
  });
  run(revision("fill_blank", { blanks: [["for"], ["range", "xrange"], ["print"]] }), [
    ["right with an alternative and spaces", blanks(" for ", "xrange", "PRINT"), null],
    ["one wrong", blanks("for", "len", "print"), wrong(2)],
    ["two wrong", blanks("while", "range", "echo"), wrong(1, 3)],
    ["all empty", blanks("", "", ""), wrong(1, 2, 3)],
    ["very long", blanks("x".repeat(100_000), "range", "print"), wrong(1)],
  ]);

  describe("that asks the owner about close answers", () => {
    run(revision("fill_blank", { blanks: [["return"], ["value"]], nearMiss: true }), [
      ["a close answer alone is not a mistake", blanks("retur", "value"), null],
      [
        "a close blank is not listed",
        blanks("retur", "nothing"),
        {
          kind: "wrong_blanks",
          blanks: [2],
          total: 2,
        },
      ],
    ]);
  });
});

const parsonsLines = [
  { id: "p", text: "total = 0", indent: 0 },
  { id: "q", text: "for x in xs:", indent: 0 },
  { id: "r", text: "total += x", indent: 1 },
  { id: "s", text: "print(total)", indent: 0 },
];

describe("reorder lines", () => {
  const question = revision("parsons", {
    lines: parsonsLines,
    distractors: [{ id: "z", text: "total =+ x" }],
  });
  run(question, [
    ["right", order(["p", "q", "r", "s"], [0, 0, 1, 0]), null],
    ["right, shifted as a whole", order(["p", "q", "r", "s"], [1, 1, 2, 1]), null],
    ["a line that does not belong", order(["p", "q", "z", "s"]), { kind: "extra_line", line: 3 }],
    [
      "first out of place",
      order(["q", "p", "r", "s"]),
      {
        kind: "line_order",
        line: 1,
        missing: 0,
      },
    ],
    ["out of place and too few", order(["p", "r"]), { kind: "line_order", line: 2, missing: 2 }],
    ["right start, lines left out", order(["p", "q"]), { kind: "missing_lines", missing: 2 }],
    [
      "only indentation",
      order(["p", "q", "r", "s"], [0, 0, 0, 0]),
      {
        kind: "indentation",
        line: 3,
      },
    ],
    [
      "first line indented wrong",
      order(["p", "q", "r", "s"], [1, 0, 1, 0]),
      {
        kind: "indentation",
        line: 1,
      },
    ],
  ]);

  describe("with an alternative order", () => {
    const either = revision("parsons", {
      lines: [
        { id: "a", text: "x = 1", indent: 0 },
        { id: "b", text: "y = 2", indent: 0 },
        { id: "c", text: "print(x + y)", indent: 0 },
      ],
      alternatives: [{ lineIds: ["b", "a", "c"] }],
    });
    run(either, [
      ["the alternative is right", order(["b", "a", "c"]), null],
      [
        "compares with the closest order",
        order(["b", "c", "a"]),
        {
          kind: "line_order",
          line: 2,
          missing: 0,
        },
      ],
    ]);
  });

  describe("where indentation does not count", () => {
    run(revision("parsons", { lines: parsonsLines, indentMatters: false }), [
      ["any indentation is right", order(["p", "q", "r", "s"], [3, 0, 1, 2]), null],
    ]);
  });
});

describe("find the bug", () => {
  const code = "def total(xs):\n    t = 1\n    for x in xs:\n        t += x\n    return t";
  const fixed = code.replace("t = 1", "t = 0");
  const question = revision("bug_fix", { codeSnippet: code, bugLines: [2], fixes: [fixed] });
  run(question, [
    ["right", fix(fixed, 2), null],
    ["wrong line", fix(fixed, 3), { kind: "wrong_line", lines: [3], unchanged: false }],
    ["wrong line, unchanged", fix(code, 3), { kind: "wrong_line", lines: [3], unchanged: true }],
    ["too many lines", fix(fixed, 2, 3), { kind: "wrong_line", lines: [2, 3], unchanged: false }],
    ["unchanged", fix(`${code}   \n\n`, 2), { kind: "unchanged_code" }],
    [
      "a fix that is not listed",
      fix(code.replace("t = 1", "t = int()"), 2),
      {
        kind: "unlisted_fix",
        lines: [2],
      },
    ],
    ["a very long unlisted fix", fix("x\n".repeat(9_000), 2), { kind: "unlisted_fix", lines: [2] }],
  ]);

  it("describes an unchanged program when no line is asked for", () => {
    const noLine = revision("bug_fix", {
      codeSnippet: code,
      bugLines: [2],
      fixes: [fixed],
      askForLine: false,
    });
    expect(describeMistake(noLine, { kind: "code_fix", code })).toEqual({
      kind: "unchanged_code",
    });
  });
});

describe("write code", () => {
  const question = revision("write_code", {
    language: "python",
    solution: "def double(n):\n    return n * 2",
    tests: [
      {
        id: "t1",
        name: "doubles two",
        kind: "call",
        functionName: "double",
        args: [2],
        expected: 4,
      },
      { id: "t2", name: "reads input", kind: "io", stdin: "3\n", expected: "6" },
    ],
    referenceCheck: { passedTestIds: ["t1", "t2"], runnerVersion: "1" },
  });
  const ran = (
    ...results: { testId: string; passed: boolean; got?: string; problem?: "error" | "timeout" }[]
  ) => ({ kind: "code_run", code: "pass", results, runnerVersion: "1" }) as const;
  const failing = (
    name: string,
    input: string,
    expected: string,
    got: string | null,
    problem: "error" | "timeout" | null = null,
  ): Mistake => ({
    kind: "failing_test",
    name,
    input,
    expected,
    got,
    shortened: false,
    problem,
  });

  run(question, [
    ["all pass", ran({ testId: "t1", passed: true }, { testId: "t2", passed: true }), null],
    [
      "the first failing test in the exercise's order",
      ran({ testId: "t2", passed: false, got: "9" }, { testId: "t1", passed: false, got: "5" }),
      failing("doubles two", "double(2)", "4", "5"),
    ],
    [
      "input and output",
      ran({ testId: "t1", passed: true }, { testId: "t2", passed: false, got: "" }),
      failing("reads input", "3\n", "6", ""),
    ],
    [
      "a program that stopped",
      ran({ testId: "t1", passed: false, problem: "error" }, { testId: "t2", passed: true }),
      failing("doubles two", "double(2)", "4", null, "error"),
    ],
    [
      "a crash",
      ran({ testId: "t1", passed: true }, { testId: "t2", passed: false, problem: "error" }),
      failing("reads input", "3\n", "6", null, "error"),
    ],
    [
      "a program that took too long",
      ran({ testId: "t1", passed: false, problem: "timeout" }, { testId: "t2", passed: true }),
      failing("doubles two", "double(2)", "4", null, "timeout"),
    ],
    [
      "an answer stored before output was sent",
      ran({ testId: "t1", passed: false }, { testId: "t2", passed: true }),
      failing("doubles two", "double(2)", "4", null),
    ],
  ]);

  it("shortens very long output, and says so", () => {
    const mistake = describeMistake(
      question,
      ran({ testId: "t1", passed: false, got: "y".repeat(20_000) }, { testId: "t2", passed: true }),
    );
    expect(mistake).toMatchObject({ got: "y".repeat(500), shortened: true });
  });
});

describe("every type", () => {
  it("says nothing about an answer whose key is unresolved", () => {
    for (const type of QUESTION_TYPES) {
      const question: RevisionLike = {
        type,
        options: [],
        answerKey: { kind: "unresolved" },
        exercise: null,
        codeSnippet: null,
      };
      expect(describeMistake(question, text("x"))).toBeNull();
    }
  });
});

describe("what may be shown", () => {
  /** A question of the usual size for each type that has a small case. */
  const lines = (count: number) =>
    revision("parsons", {
      lines: "abcde"
        .slice(0, count)
        .split("")
        .map((id) => ({ id, text: id, indent: 0 })),
      distractors: [{ id: "z", text: "z" }],
    });
  const choice = (count: number, type: "mcq_single" | "mcq_multi" = "mcq_multi") =>
    revision(type, { options: choices.slice(0, count), correctOptionIds: ["a"] });
  const program = (code: string) =>
    revision("bug_fix", { codeSnippet: code, bugLines: [1], fixes: ["fixed"] });
  const usual: Record<Mistake["kind"], RevisionLike> = {
    wrong_choice: choice(4, "mcq_single"),
    wrong_choices: choice(4),
    output_line: revision("output_prediction", { accepted: ["x"] }),
    output_length: revision("output_prediction", { accepted: ["x"] }),
    capitals_or_spacing: revision("output_prediction", { accepted: ["x"] }),
    wrong_blanks: revision("fill_blank", { blanks: [["x"], ["y"]] }),
    extra_line: lines(5),
    line_order: lines(5),
    missing_lines: lines(5),
    indentation: lines(5),
    wrong_line: program("a\nb\nc"),
    unchanged_code: program("a\nb\nc"),
    unlisted_fix: program("a\nb\nc"),
    failing_test: program("a\nb\nc"),
  };

  /** One full mistake of every kind, with a marker in each field that gives the answer away. */
  const SECRET = "secret-value";
  const full: { [K in Mistake["kind"]]: Extract<Mistake, { kind: K }> } = {
    wrong_choice: { kind: "wrong_choice", optionId: "picked" },
    wrong_choices: { kind: "wrong_choices", several: true, wrongOptionIds: [SECRET], missed: 1 },
    output_line: {
      kind: "output_line",
      line: 2,
      lengthDiffers: true,
      missing: 3,
      extra: 0,
      expected: SECRET,
      got: SECRET,
    },
    output_length: { kind: "output_length", missing: 1, extra: 0 },
    capitals_or_spacing: { kind: "capitals_or_spacing", differs: "capitals", line: 1 },
    wrong_blanks: { kind: "wrong_blanks", blanks: [1], total: 2 },
    extra_line: { kind: "extra_line", line: 1 },
    line_order: { kind: "line_order", line: 1, missing: 2 },
    missing_lines: { kind: "missing_lines", missing: 2 },
    indentation: { kind: "indentation", line: 1 },
    wrong_line: { kind: "wrong_line", lines: [1], unchanged: false },
    unchanged_code: { kind: "unchanged_code" },
    unlisted_fix: { kind: "unlisted_fix", lines: [1] },
    failing_test: {
      kind: "failing_test",
      name: "n",
      input: "i",
      expected: SECRET,
      got: SECRET,
      shortened: false,
      problem: null,
    },
  };
  const verdict = (mistake: Mistake | null, question = usual[mistake!.kind]) =>
    limitMistake(mistake, "verdict", question);

  it("lists every kind", () => {
    expect(Object.keys(full).sort()).toEqual([...MISTAKE_KINDS].sort());
  });

  it.each(Object.values(full))("$kind: everything, or nothing", (mistake) => {
    expect(limitMistake(mistake, "full", usual[mistake.kind])).toEqual(mistake);
    expect(limitMistake(mistake, "none", usual[mistake.kind])).toBeNull();
  });

  it.each(Object.values(full))("$kind: no correct value while a retry is pending", (mistake) => {
    const shown = JSON.stringify(verdict(mistake));
    expect(shown).not.toContain(SECRET);
    for (const field of ["expected", "wrongOptionIds", "missed", "missing", "extra", "differs"]) {
      expect(shown).not.toContain(`"${field}"`);
    }
  });

  it("turns a formatting difference into a line number while a retry is pending", () => {
    expect(verdict(full.capitals_or_spacing)).toEqual({
      kind: "output_line",
      line: 1,
      lengthDiffers: false,
    });
    expect(
      verdict(
        { kind: "capitals_or_spacing", differs: "capitals" },
        revision("short_answer", { accepted: ["Len"], caseSensitive: true }),
      ),
    ).toBeNull();
  });

  describe("where the exercise is so small that more would give the answer away", () => {
    /** What is shown for a real answer while its retry is pending. */
    const pending = (question: RevisionLike, response: QuestionResponse) =>
      mistakeForAttempt(question, { response, gradingOutcome: "incorrect" }, "verdict");

    it("says nothing about two choices", () => {
      expect(pending(choice(2, "mcq_single"), options("b"))).toBeNull();
      expect(pending(choice(2), options("b"))).toBeNull();
      expect(pending(choice(2), options("a", "b"))).toBeNull();
    });

    it("never says how many choices to change", () => {
      expect(pending(choice(4), options("b", "c", "d"))).toEqual({
        kind: "wrong_choices",
        several: true,
      });
      expect(pending(choice(4), options("a", "b"))).toEqual({
        kind: "wrong_choices",
        several: false,
      });
    });

    it("says nothing about a two-line reorder exercise", () => {
      expect(pending(lines(2), order(["b", "a"]))).toBeNull();
      expect(pending(lines(2), order(["a"]))).toBeNull();
      expect(pending(lines(2), order(["a", "z"]))).toBeNull();
      expect(pending(lines(2), order(["a", "b"], [0, 1]))).toBeNull();
    });

    it("does not name the line when two are left to order", () => {
      expect(pending(lines(4), order(["a", "b", "d", "c"]))).toEqual({ kind: "line_order" });
      expect(pending(lines(4), order(["a", "c", "b", "d"]))).toEqual({
        kind: "line_order",
        line: 2,
      });
    });

    it("does not say that only one line is left to add", () => {
      expect(pending(lines(3), order(["a", "b"]))).toBeNull();
      expect(pending(lines(4), order(["a", "b"]))).toEqual({ kind: "missing_lines" });
    });

    it("does not say which line's indentation is wrong", () => {
      expect(pending(lines(3), order(["a", "b", "c"], [0, 0, 1]))).toEqual({
        kind: "indentation",
      });
    });

    it("says nothing about capitals in a single blank", () => {
      const single = revision("fill_blank", { blanks: [["True"]], caseSensitive: true });
      expect(pending(single, blanks("true"))).toEqual({
        kind: "wrong_blanks",
        blanks: [1],
        total: 1,
      });
    });

    it("does not count the lines of output", () => {
      const loop = revision("output_prediction", { accepted: ["0\n1\n2"] });
      expect(pending(loop, text("0\n1"))).toEqual({ kind: "output_length" });
    });

    it("does not rule out every other line of a short program", () => {
      expect(pending(program("a\nb"), fix("changed", 2))).toBeNull();
      // Blank lines cannot hold the bug.
      expect(pending(program("a\n\nb"), fix("changed", 3))).toBeNull();
      expect(pending(program("a\nb\nc"), fix("changed", 2))).toEqual({
        kind: "wrong_line",
        lines: [2],
        unchanged: false,
      });
    });
  });

  it("does not let a wrong line that was left unchanged give away the right one", () => {
    const question = program("a\nb\nc");
    expect(verdict({ kind: "wrong_line", lines: [2], unchanged: true }, question)).toEqual(
      verdict({ kind: "unchanged_code" }, question),
    );
  });

  it("follows the stored grade", () => {
    const question = choice(3, "mcq_single");
    const attempt = (gradingOutcome: "correct" | "incorrect" | "uncertain") => ({
      response: options("b"),
      gradingOutcome,
    });
    expect(mistakeForAttempt(question, attempt("incorrect"), "full")).not.toBeNull();
    expect(mistakeForAttempt(question, attempt("correct"), "full")).toBeNull();
    expect(mistakeForAttempt(question, attempt("uncertain"), "full")).toBeNull();
    expect(mistakeForAttempt(question, attempt("incorrect"), "none")).toBeNull();
  });
});
