import { describe, expect, it } from "vitest";
import type { AnswerKey } from "@/lib/schemas";
import { codeTokens, leaksAnswer, leaksCode, protectedCode } from "./leak";

const options = [
  { id: "a", text: "A stack" },
  { id: "b", text: "A queue" },
  { id: "c", text: "A tree" },
];
const mcq: AnswerKey = { kind: "options", correctOptionIds: ["b"] };

describe("leaksAnswer", () => {
  it("refuses the correct option text, in any case and spacing", () => {
    expect(leaksAnswer("Think about a QUEUE here.", mcq, options)).toBe(true);
    expect(leaksAnswer("it is  a   queue!", mcq, options)).toBe(true);
  });

  it("refuses 'option B' style disclosures", () => {
    for (const text of [
      "Option B.",
      "The answer is B",
      "choose (B)",
      "Option b is right",
      "answer: b",
    ]) {
      expect(leaksAnswer(text, mcq, options), text).toBe(true);
    }
  });

  it("does not trip on unrelated one-letter words or other options", () => {
    expect(leaksAnswer("Read the question and note a key word.", mcq, options)).toBe(false);
    expect(leaksAnswer("Rule out a stack: it removes the newest item.", mcq, options)).toBe(false);
    expect(leaksAnswer("Think about first-in, first-out order.", mcq, options)).toBe(false);
  });

  it("checks accepted text answers and blanks", () => {
    const text: AnswerKey = {
      kind: "text",
      accepted: ["Binary Search", "bsearch"],
      caseSensitive: false,
    };
    expect(leaksAnswer("Use binary   search.", text, [])).toBe(true);
    expect(leaksAnswer("Halve the range each step.", text, [])).toBe(false);
    const blanks: AnswerKey = {
      kind: "blanks",
      blanks: [["O(n)"], ["stack"]],
      caseSensitive: false,
    };
    expect(leaksAnswer("The second blank is a stack.", blanks, [])).toBe(true);
    expect(leaksAnswer("Think about last in first out.", blanks, [])).toBe(false);
  });

  it("only counts a single-character answer when stated as the answer", () => {
    const num: AnswerKey = { kind: "text", accepted: ["7"], caseSensitive: false };
    expect(leaksAnswer("The answer is 7.", num, [])).toBe(true);
    expect(leaksAnswer("Add 3 and 4 together.", num, [])).toBe(false);
    expect(leaksAnswer("There are 7 days in a week, but that is unrelated.", num, [])).toBe(false);
  });

  it("has nothing to leak for an unresolved key", () => {
    expect(leaksAnswer("Anything", { kind: "unresolved" }, [])).toBe(false);
  });
});

describe("leaksCode", () => {
  const writeCode = {
    answerKey: {
      kind: "reference",
      solution: [
        "def count_evens(nums):",
        "    total = 0",
        "    for n in nums:",
        "        if n % 2 == 0:",
        "            total += 1",
        "    return total",
      ].join("\n"),
    } as AnswerKey,
    exercise: { starterCode: "def count_evens(nums):\n    pass" },
  };

  it("reads code as tokens, dropping comments but not strings", () => {
    expect(codeTokens('x = a+b  # add them\ny = "#1" // note')).toEqual([
      "x",
      "=",
      "a",
      "+",
      "b",
      "y",
      "=",
      '"#1"',
    ]);
  });

  it("refuses help that pastes the reference solution, even reformatted or partly", () => {
    const pasted = `Here you go:\n\`\`\`python\n${writeCode.answerKey.kind === "reference" ? writeCode.answerKey.solution : ""}\n\`\`\``;
    expect(leaksCode(pasted, writeCode)).toBe(true);
    expect(
      leaksCode("total=0\nfor n in nums:\n  if n%2==0: total+=1\nreturn total", writeCode),
    ).toBe(true);
  });

  it("allows explaining the approach in words, and repeating the starter code", () => {
    expect(
      leaksCode(
        "Keep a counter that starts at zero. Visit each number; when dividing it by 2 leaves no remainder, add one to the counter. Return the counter at the end.",
        writeCode,
      ),
    ).toBe(false);
    expect(leaksCode("Start from def count_evens(nums): and replace pass.", writeCode)).toBe(false);
  });

  it("allows a worked example of a different problem with ordinary code", () => {
    expect(
      leaksCode(
        "A similar problem: sum the odd numbers.\ndef sum_odds(values):\n    s = 0\n    for v in values:\n        if v % 2 == 1:\n            s += v\n    return s",
        writeCode,
      ),
    ).toBe(false);
  });

  const bugFix = {
    answerKey: {
      kind: "code_fix",
      bugLines: [1],
      fixes: ["for i in range(1, 4):\n    print(i)"],
      original: "for i in range(1, 3):\n    print(i)",
      ignoreIndentation: false,
    } as AnswerKey,
  };

  it("refuses the corrected line of a bug fix, but not quoting the buggy code", () => {
    expect(leaksCode("It should be range(1, 4) instead.", bugFix)).toBe(true);
    expect(leaksCode("Look at range(1, 3): which numbers does it produce?", bugFix)).toBe(false);
    expect(leaksCode("The loop stops one number too early.", bugFix)).toBe(false);
  });

  it("catches a fix that only changes punctuation, which the word check cannot see", () => {
    const punctuation = {
      answerKey: {
        kind: "code_fix",
        bugLines: [2],
        fixes: ["x = int(input())\nif x == 5:\n    print('five')"],
        original: "x = int(input())\nif x = 5:\n    print('five')",
        ignoreIndentation: false,
      } as AnswerKey,
    };
    expect(leaksAnswer("Write if x == 5: instead.", punctuation.answerKey, [])).toBe(false);
    expect(leaksCode("Write if x == 5: instead.", punctuation)).toBe(true);
    expect(leaksCode("Is = the right operator for comparing?", punctuation)).toBe(false);
  });

  const parsons = {
    answerKey: {
      kind: "order",
      lineIds: ["b", "a", "c"],
      indents: [0, 1, 1],
      indentMatters: true,
    } as AnswerKey,
    exercise: {
      lines: [
        { id: "a", text: "total = total + n" },
        { id: "b", text: "for n in nums:" },
        { id: "c", text: "print(total)" },
      ],
    },
  };

  it("refuses a Parsons solution in order, but not naming one line", () => {
    expect(protectedCode(parsons).programs).toEqual([
      "for n in nums:\n    total = total + n\n    print(total)",
    ]);
    expect(leaksCode("for n in nums:\n  total = total + n\n  print(total)", parsons)).toBe(true);
    expect(leaksCode("Which line has to come first: total = total + n?", parsons)).toBe(false);
  });

  it("has nothing to protect for a question whose answer is not code", () => {
    expect(leaksCode("The answer is a queue", { answerKey: mcq })).toBe(false);
  });
});

describe("answer phrases for code", () => {
  it("never counts a line the student can already see in the starter code", () => {
    const key: AnswerKey = { kind: "reference", solution: "def add(a, b):\n    return a + b" };
    expect(
      leaksAnswer("Keep def add(a, b): as the first line.", key, [], ["def add(a, b):\n    pass"]),
    ).toBe(false);
    expect(leaksAnswer("Keep def add(a, b): as the first line.", key, [])).toBe(true);
  });
});
