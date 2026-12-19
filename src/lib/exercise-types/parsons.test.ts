import { describe, expect, it } from "vitest";
import { questionContentSchema } from "@/lib/schemas";
import { gradeResponse } from "@/server/grading";
import { exerciseType, shuffleParsonsLines } from "./index";

const content = (over: Record<string, unknown> = {}) =>
  questionContentSchema.parse({
    type: "parsons",
    prompt: "Print the even numbers below 6.",
    lines: [
      { id: "zq", text: "for i in range(6):", indent: 0 },
      { id: "b4", text: "if i % 2 == 0:", indent: 1 },
      { id: "m1", text: "print(i)", indent: 2 },
    ],
    distractors: [{ id: "x0", text: "print(i + 1)" }],
    ...over,
  });

const revisionOf = (c: ReturnType<typeof content>) =>
  exerciseType("parsons").toRevision(c as never);
const order = (lineIds: string[], indents: number[]) => ({
  kind: "order" as const,
  lineIds,
  indents,
});

describe("Parsons content", () => {
  it("stores lines sorted by id, so the stored order says nothing about the solution", () => {
    const revision = revisionOf(content());
    const exercise = revision.exercise as { lines: { id: string }[] };
    expect(exercise.lines.map((l) => l.id)).toEqual(["b4", "m1", "x0", "zq"]);
    expect(revision.answerKey).toMatchObject({ kind: "order", lineIds: ["zq", "b4", "m1"] });
  });

  it("refuses duplicate ids and alternatives that use other lines", () => {
    expect(
      questionContentSchema.safeParse({
        type: "parsons",
        prompt: "x",
        lines: [
          { id: "a", text: "one", indent: 0 },
          { id: "a", text: "two", indent: 0 },
        ],
      }).success,
    ).toBe(false);
    const bad = questionContentSchema.safeParse({
      type: "parsons",
      prompt: "x",
      lines: [
        { id: "a", text: "one", indent: 0 },
        { id: "b", text: "two", indent: 0 },
      ],
      alternatives: [{ lineIds: ["a", "c"] }],
    });
    expect(bad.success).toBe(false);
  });
});

describe("grading Parsons", () => {
  const revision = revisionOf(content());

  it("accepts the solution order and indentation", () => {
    expect(gradeResponse(revision, order(["zq", "b4", "m1"], [0, 1, 2]))).toBe("correct");
  });

  it("accepts a whole answer shifted right, but not a wrong indent", () => {
    expect(gradeResponse(revision, order(["zq", "b4", "m1"], [1, 2, 3]))).toBe("correct");
    expect(gradeResponse(revision, order(["zq", "b4", "m1"], [0, 1, 1]))).toBe("incorrect");
  });

  it("marks a wrong order, a missing line or a distractor as wrong", () => {
    expect(gradeResponse(revision, order(["b4", "zq", "m1"], [0, 1, 2]))).toBe("incorrect");
    expect(gradeResponse(revision, order(["zq", "b4"], [0, 1]))).toBe("incorrect");
    expect(gradeResponse(revision, order(["zq", "b4", "x0"], [0, 1, 2]))).toBe("incorrect");
  });

  it("ignores indentation when it does not count", () => {
    const loose = revisionOf(content({ indentMatters: false }));
    expect(gradeResponse(loose, order(["zq", "b4", "m1"], [0, 0, 0]))).toBe("correct");
  });

  it("accepts a listed alternative order", () => {
    const twoPrints = revisionOf(
      questionContentSchema.parse({
        type: "parsons",
        prompt: "Print a then b, in either order.",
        lines: [
          { id: "p1", text: 'print("a")', indent: 0 },
          { id: "p2", text: 'print("b")', indent: 0 },
        ],
        alternatives: [{ lineIds: ["p2", "p1"] }],
      }),
    );
    expect(gradeResponse(twoPrints, order(["p2", "p1"], [0, 0]))).toBe("correct");
    expect(gradeResponse(twoPrints, order(["p1", "p2"], [0, 0]))).toBe("correct");
  });
});

describe("shuffleParsonsLines", () => {
  const lines = ["a", "b", "c", "d"].map((id) => ({ id, text: id }));
  const solution = ["a", "b", "c", "d"];

  it("gives the same order for the same seed and differing orders across seeds", () => {
    const first = shuffleParsonsLines(lines, "s1:q:1", [solution]);
    expect(shuffleParsonsLines(lines, "s1:q:1", [solution])).toEqual(first);
    const orders = new Set(
      Array.from({ length: 30 }, (_, i) =>
        shuffleParsonsLines(lines, `s${i}:q:1`, [solution])
          .map((l) => l.id)
          .join(""),
      ),
    );
    expect(orders.size).toBeGreaterThan(5);
  });

  it("never starts in a valid solution order", () => {
    for (let i = 0; i < 300; i++) {
      const ids = shuffleParsonsLines(lines, `seed-${i}`, [solution, ["b", "a", "c", "d"]]).map(
        (l) => l.id,
      );
      expect(ids.join("")).not.toBe("abcd");
      expect(ids.join("")).not.toBe("bacd");
    }
  });

  it("never shows the solution lines in a valid order with distractors mixed in", () => {
    const withDistractors = [...lines, { id: "x", text: "x" }, { id: "y", text: "y" }];
    for (let i = 0; i < 500; i++) {
      const solutionOrder = shuffleParsonsLines(withDistractors, `seed-${i}`, [solution])
        .map((l) => l.id)
        .filter((id) => solution.includes(id))
        .join("");
      expect(solutionOrder, `seed-${i}`).not.toBe("abcd");
    }
  });
});
