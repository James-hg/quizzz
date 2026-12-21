import { describe, expect, it } from "vitest";
import { gradeStep, matchCompleted, normalizeStep, type Path, type Step } from "./steps";

const step = (code: string, dependsOn: number[] = [], alternatives: string[] = []): Step => ({
  code,
  dependsOn,
  alternatives,
});

const loop: Path = {
  id: "loop",
  steps: [
    step("total = 0"),
    step("count = 0"),
    step("for x in items:", [0, 1]),
    step("    total += x", [2], ["total = total + x"]),
    step("return total", [3]),
  ],
};
const builtin: Path = {
  id: "builtin",
  steps: [step("total = 0"), step("total = sum(items)", [0]), step("return total", [1])],
};
const grade = (completed: string[], answer: string, paths = [loop, builtin]) =>
  gradeStep({ paths, pathId: "loop", completed, answer });

describe("normalizeStep", () => {
  it("ignores spacing around punctuation and common indentation, not inside strings", () => {
    expect(normalizeStep("    total+=x")).toBe(normalizeStep("total += x"));
    expect(normalizeStep('print( "a  b" )')).toBe('print("a  b")');
    expect(normalizeStep("return x;")).toBe("return x");
    expect(normalizeStep("if a:\n    b()")).not.toBe(normalizeStep("if a:\nb()"));
    expect(normalizeStep("returnx")).not.toBe(normalizeStep("return x"));
  });
});

describe("gradeStep", () => {
  it("accepts the step, and a listed alternative wording", () => {
    const done = ["total = 0", "count = 0", "for x in items:"];
    expect(grade(done, "total+=x")).toEqual({ matched: true, pathId: "loop", stepIndex: 3 });
    expect(grade(done, "total = total + x")).toMatchObject({ matched: true });
    expect(grade(done, "total -= x")).toEqual({ matched: false });
  });

  it("accepts independent steps in either order, but not a step before what it needs", () => {
    expect(grade([], "count = 0")).toMatchObject({ matched: true, stepIndex: 1 });
    expect(grade(["count = 0"], "total = 0")).toMatchObject({ matched: true, stepIndex: 0 });
    expect(grade(["total = 0"], "for x in items:")).toEqual({ matched: false });
  });

  it("switches to another method that agrees with what is already there", () => {
    expect(grade(["total = 0"], "total = sum(items)")).toEqual({
      matched: true,
      pathId: "builtin",
      stepIndex: 1,
    });
    // After a step only the loop has, the other method no longer fits.
    expect(grade(["total = 0", "count = 0"], "total = sum(items)")).toEqual({ matched: false });
  });

  it("says nothing matches an empty answer", () => {
    expect(grade([], "  \n ")).toEqual({ matched: false });
    expect(matchCompleted(loop, ["return total"])).toBeNull();
  });
});
