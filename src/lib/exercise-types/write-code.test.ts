import { describe, expect, it } from "vitest";
import { questionContentSchema } from "@/lib/schemas";
import { gradeResponse } from "@/server/grading";
import { exerciseType } from "./index";

const CONTENT = {
  type: "write_code",
  prompt: "Write add.",
  language: "python",
  starterCode: "def add(a, b):\n    pass",
  solution: "def add(a, b):\n    return a + b",
  tests: [{ id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 }],
  referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" },
};

const revision = (extra: Record<string, unknown> = {}) =>
  exerciseType("write_code").toRevision(
    questionContentSchema.parse({ ...CONTENT, ...extra }) as never,
  );
const parse = (extra: Record<string, unknown>) =>
  questionContentSchema.safeParse({ ...CONTENT, ...extra });

describe("write_code content", () => {
  it("needs the runner's proof that the solution passes every test, for runnable languages", () => {
    expect(parse({ referenceCheck: undefined }).success).toBe(false);
    expect(
      parse({
        tests: [...CONTENT.tests, { id: "t2", name: "more", kind: "io", expected: "x" }],
      }).success,
    ).toBe(false);
    expect(parse({}).success).toBe(true);
  });
  it("needs a checked, output-only test for C", () => {
    const io = [{ id: "t1", name: "prints", kind: "io", expected: "3" }];
    expect(parse({ language: "c", tests: io }).success).toBe(true);
    expect(parse({ language: "c", tests: io, referenceCheck: undefined }).success).toBe(false);
    expect(parse({ language: "c" }).success).toBe(false); // its test calls a function
  });
  it("lets Java and C++ be saved without a check, since they cannot run", () => {
    expect(
      parse({
        language: "java",
        referenceCheck: undefined,
        tests: [{ id: "t1", name: "prints", kind: "io", expected: "1" }],
      }).success,
    ).toBe(true);
  });
  it("refuses duplicate test ids, no tests, and a bad function name", () => {
    const t = CONTENT.tests[0]!;
    expect(parse({ tests: [t, t] }).success).toBe(false);
    expect(parse({ tests: [] }).success).toBe(false);
    expect(parse({ tests: [{ ...t, functionName: "add(1)" }] }).success).toBe(false);
  });
  it("keeps the solution in the answer key, and the tests in the exercise", () => {
    const r = revision();
    expect(r.answerKey).toEqual({ kind: "reference", solution: CONTENT.solution });
    expect(r.exercise).toMatchObject({
      language: "python",
      tests: CONTENT.tests,
      referenceChecked: { runnerVersion: "test" },
    });
  });
  it("shows play the starter code and tests, never the solution", () => {
    const extras = exerciseType("write_code").playExtras(revision());
    expect(JSON.stringify(extras)).not.toContain("return a + b");
    expect(extras).toMatchObject({
      writeCode: { runnable: true, starterCode: CONTENT.starterCode },
    });
  });
});

describe("write_code responses", () => {
  const response = (results: { testId: string; passed: boolean }[], code = "x = 1") => ({
    kind: "code_run" as const,
    code,
    results,
    runnerVersion: "test",
  });
  const problem = (r: ReturnType<typeof response>, rev = revision()) =>
    exerciseType("write_code").responseProblem(rev as never, r);

  it("needs every test reported once, and some code", () => {
    expect(problem(response([{ testId: "t1", passed: true }]))).toBeNull();
    expect(problem(response([]))).toMatch(/every test/);
    expect(problem(response([{ testId: "zz", passed: true }]))).toMatch(/every test/);
    expect(problem(response([{ testId: "t1", passed: true }], "  "))).toMatch(/code first/);
  });
  it("is not accepted for a language that cannot run yet", () => {
    const java = revision({
      language: "java",
      referenceCheck: undefined,
      tests: [{ id: "t1", name: "p", kind: "io", expected: "1" }],
    });
    expect(problem(response([{ testId: "t1", passed: true }]), java)).toMatch(/not available/);
  });
  it("grades all-passed as correct and anything else as incorrect", () => {
    const rev = revision();
    expect(gradeResponse(rev as never, response([{ testId: "t1", passed: true }]))).toBe("correct");
    expect(gradeResponse(rev as never, response([{ testId: "t1", passed: false }]))).toBe(
      "incorrect",
    );
  });
});
