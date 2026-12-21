import { describe, expect, it } from "vitest";
import { evaluate, EvaluationError } from "./expression";
import { generateInstance, paramsKey, templateSpecSchema, type TemplateSpec } from "./template";

describe("evaluate", () => {
  it.each([
    ["2 + 3 * 4", "14"],
    ["(2 + 3) * 4", "20"],
    ["7 / 2", "3.5"],
    ["6 / 3", "2.0"],
    ["7 // 2", "3"],
    ["-7 // 2", "-4"],
    ["-7 % 3", "2"],
    ["7 % -3", "-2"],
    ["2 ** 3 ** 2", "512"],
    ["-2 ** 2", "-4"],
    ['"ab" * 3', "ababab"],
    ['"a" + "b"', "ab"],
    ['len("hello")', "5"],
    ['str(3) + "4"', "34"],
    ['int("12") + 1', "13"],
    ["range_sum(0, 5)", "10"],
    ["range_sum(10, 0, -3)", "22"],
    ["range_count(0, 10, 3)", "4"],
    ["max(3, 9, 2) - min(3, 9, 2)", "7"],
    ["3 > 2", "True"],
    ['"a" == "b"', "False"],
    ["1.5 + 1.5", "3.0"],
  ])("computes %s as Python would", (source, expected) => {
    expect(evaluate(source, {})).toBe(expected);
  });

  it("reads parameters by name", () => {
    expect(evaluate("a * b + len(w)", { a: 3, b: 4, w: "cat" })).toBe("15");
  });

  it.each([
    "1 / 0",
    "2 ** 1000",
    '"a" - 1',
    "unknown + 1",
    "open('x')",
    "a.b",
    "__import__('os')",
    "constructor",
    "1; 2",
    "[1, 2]",
    "range_sum(0, 100000000)",
    '"x" * 100000',
    "(".repeat(100) + "1" + ")".repeat(100),
  ])("refuses %s", (source) => {
    expect(() => evaluate(source, {})).toThrow(EvaluationError);
  });
});

const spec = (over: Partial<TemplateSpec> = {}): TemplateSpec =>
  templateSpecSchema.parse({
    prompt: "What does print({a} // {b}) show?",
    parameters: [
      { name: "a", min: 10, max: 40 },
      { name: "b", min: 2, max: 6 },
    ],
    answer: "a // b",
    distractors: ["a / b", "a % b", "a // b + 1"],
    ...over,
  });

/** A repeatable random source. */
const seeded = (seed: number) => () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 2147483647;
};

describe("generateInstance", () => {
  it("computes every instance's answer from its own values, with distinct wrong answers", () => {
    const random = seeded(7);
    for (let i = 0; i < 300; i++) {
      const result = generateInstance(spec(), { random, used: new Set(), parentPrompt: "x" });
      if (!result.ok) throw new Error(result.reason);
      const { params, prompt, answer, distractors } = result.instance;
      const a = params.a as number;
      const b = params.b as number;
      expect(answer).toBe(String(Math.floor(a / b)));
      expect(prompt).toBe(`What does print(${a} // ${b}) show?`);
      expect(distractors.length).toBeGreaterThanOrEqual(2);
      expect(new Set([answer, ...distractors]).size).toBe(distractors.length + 1);
    }
  });

  it("never repeats values or the original question, and says so when nothing is left", () => {
    const small = spec({
      parameters: [
        { name: "a", choices: [8, 9] },
        { name: "b", choices: [2, 4] },
      ],
      distractors: [],
    });
    const used = new Set([paramsKey({ a: 8, b: 2 }), paramsKey({ a: 8, b: 4 })]);
    const only = generateInstance(small, {
      random: seeded(1),
      used,
      parentPrompt: "What does print(9 // 2) show?",
    });
    expect(only).toMatchObject({ ok: true, instance: { params: { a: 9, b: 4 } } });
    used.add(paramsKey({ a: 9, b: 4 }));
    const none = generateInstance(small, {
      random: seeded(1),
      used,
      parentPrompt: "What does print(9 // 2) show?",
    });
    expect(none.ok).toBe(false);
  });

  it("withholds instances that cannot be computed", () => {
    const result = generateInstance(spec({ answer: "a // (b - b)" }), {
      random: seeded(3),
      used: new Set(),
      parentPrompt: "x",
    });
    expect(result).toEqual({ ok: false, reason: "division by zero" });
  });

  it("refuses a template whose placeholders and parameters disagree", () => {
    expect(() => spec({ prompt: "print({a} // {c})" })).toThrow();
    expect(() => spec({ prompt: "print({a})" })).toThrow();
  });
});
