import { describe, expect, it } from "vitest";
import type { OwnerQuestionView } from "@/lib/client/types";
import { emptyDraft, validateDraft } from "./draft";
import {
  emptyTest,
  nextTestId,
  testProblem,
  writeCodeFromQuestion,
  writeCodeToInput,
} from "./write-code-draft";

const callTest = (over = {}) => ({
  ...emptyTest(),
  name: "adds",
  kind: "call" as const,
  functionName: "add",
  args: "[1, 2]",
  expected: "3",
  ...over,
});

describe("write-code drafts", () => {
  it("numbers new tests without reusing an id", () => {
    expect(nextTestId([{ id: "t1" }, { id: "t3" }])).toBe("t4");
    expect(nextTestId([{ id: "t1" }])).toBe("t2");
  });

  it("explains a bad test row in plain words", () => {
    expect(testProblem({ ...emptyTest(), name: "" }, 1)).toMatch(/name/);
    expect(testProblem({ ...emptyTest(), name: "x", expected: " " }, 2)).toMatch(/print/);
    expect(testProblem(callTest({ functionName: "" }), 1)).toMatch(/function/);
    expect(testProblem(callTest({ args: "1, 2" }), 1)).toMatch(/JSON list/);
    expect(testProblem(callTest({ expected: "three" }), 1)).toMatch(/JSON/);
    expect(testProblem(callTest(), 1)).toBeNull();
  });

  it("turns rows into what the server takes", () => {
    const draft = {
      language: "python" as const,
      starterCode: "",
      solution: "def add(a, b): return a + b",
      tests: [
        callTest(),
        { ...emptyTest([{ id: "t1" }]), name: "hello", expected: "Hi", stdin: "Ada" },
      ],
    };
    expect(writeCodeToInput(draft).tests).toEqual([
      {
        id: "t1",
        name: "adds",
        compare: "trimmed",
        kind: "call",
        functionName: "add",
        args: [1, 2],
        expected: 3,
      },
      { id: "t2", name: "hello", compare: "trimmed", kind: "io", stdin: "Ada", expected: "Hi" },
    ]);
  });

  it("loads a saved exercise back into the form", () => {
    const q = {
      answerKey: { kind: "reference", solution: "S" },
      exercise: {
        language: "javascript",
        starterCode: "// go",
        referenceChecked: null,
        tests: [{ id: "a", name: "n", kind: "call", functionName: "f", args: [1], expected: [2] }],
      },
    } as unknown as OwnerQuestionView;
    expect(writeCodeFromQuestion(q)).toMatchObject({
      language: "javascript",
      solution: "S",
      tests: [{ id: "a", kind: "call", args: "[1]", expected: "[2]", compare: "trimmed" }],
    });
  });

  it("validates the whole draft, with the runner's proof passed in", () => {
    const draft = {
      ...emptyDraft("write_code"),
      prompt: "Write add.",
      writeCode: {
        language: "python" as const,
        starterCode: "",
        solution: "def add(a, b): return a + b",
        tests: [callTest()],
      },
    };
    const noProof = validateDraft(draft);
    expect(noProof.ok ? null : noProof.errors.writeCode).toMatch(/run the reference solution/);
    const withProof = validateDraft(draft, {
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" },
    });
    expect(withProof.ok).toBe(true);
    const noSolution = validateDraft({
      ...draft,
      writeCode: { ...draft.writeCode, solution: " " },
    });
    expect(noSolution.ok ? null : noSolution.errors.writeCode).toBe(
      "Write the reference solution.",
    );
  });
});
