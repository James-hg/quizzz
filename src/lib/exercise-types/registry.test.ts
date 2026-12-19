import { describe, expect, it } from "vitest";
import { questionContentSchema, responseSchema, type QuestionResponse } from "@/lib/schemas";
import { evalCaseSchema } from "@/lib/schemas/eval";
import { checkSupportedType } from "@/server/content-checks/checks";
import { questionType as questionTypeEnum } from "@/server/db/schema/enums";
import { gradeResponse } from "@/server/grading";
import { GRADERS } from "@/server/grading/types";
import {
  EXERCISE_TYPES,
  QUESTION_TYPES,
  TYPE_LABELS,
  exerciseType,
  playExtras,
  responseProblem,
  type QuestionType,
} from "./index";

/**
 * One worked example per type. A record over every type, so a new type without an example here
 * does not compile, and every check below runs for it automatically.
 */
const EXAMPLES: {
  [T in QuestionType]: { content: unknown; correct: QuestionResponse; wrong: QuestionResponse };
} = {
  mcq_single: {
    content: {
      type: "mcq_single",
      prompt: "What does len([1, 2]) return?",
      options: [
        { id: "a", text: "1" },
        { id: "b", text: "2" },
      ],
      correctOptionIds: ["b"],
    },
    correct: { kind: "options", selectedOptionIds: ["b"] },
    wrong: { kind: "options", selectedOptionIds: ["a"] },
  },
  mcq_multi: {
    content: {
      type: "mcq_multi",
      prompt: "Which are immutable in Python?",
      options: [
        { id: "a", text: "tuple-type" },
        { id: "b", text: "list-type" },
        { id: "c", text: "str-type" },
      ],
      correctOptionIds: ["a", "c"],
    },
    correct: { kind: "options", selectedOptionIds: ["c", "a"] },
    wrong: { kind: "options", selectedOptionIds: ["a"] },
  },
  short_answer: {
    content: {
      type: "short_answer",
      prompt: "Which keyword defines a function in Python?",
      accepted: ["def"],
    },
    correct: { kind: "text", text: " DEF " },
    wrong: { kind: "text", text: "function" },
  },
  fill_blank: {
    content: {
      type: "fill_blank",
      prompt: "Complete the loop.",
      codeSnippet: "for i in ___(3):\n    print(i)",
      blanks: [["range"]],
    },
    correct: { kind: "blanks", values: ["range"] },
    wrong: { kind: "blanks", values: ["len"] },
  },
  output_prediction: {
    content: {
      type: "output_prediction",
      prompt: "What does this print?",
      codeSnippet: "print(7 // 2)",
      accepted: ["3"],
    },
    correct: { kind: "text", text: "3\n" },
    wrong: { kind: "text", text: "3.5" },
  },
  parsons: {
    content: {
      type: "parsons",
      prompt: "Put the lines in order to print 0, 1, 2.",
      lines: [
        { id: "k7", text: "for i in range(3):", indent: 0 },
        { id: "a2", text: "print(i)", indent: 1 },
      ],
      distractors: [{ id: "q9", text: "print(i + 1)" }],
    },
    correct: { kind: "order", lineIds: ["k7", "a2"], indents: [0, 1] },
    wrong: { kind: "order", lineIds: ["k7", "q9"], indents: [0, 1] },
  },
  write_code: {
    content: {
      type: "write_code",
      prompt: "Write add(a, b).",
      language: "python",
      starterCode: "def add(a, b):\n    pass",
      solution: "def add(a, b):\n    return a + b",
      tests: [
        { id: "t1", name: "adds", kind: "call", functionName: "add", args: [1, 2], expected: 3 },
      ],
      referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" },
    },
    correct: {
      kind: "code_run",
      code: "def add(a, b):\n    return b + a",
      results: [{ testId: "t1", passed: true }],
      runnerVersion: "test",
    },
    wrong: {
      kind: "code_run",
      code: "def add(a, b):\n    return 0",
      results: [{ testId: "t1", passed: false }],
      runnerVersion: "test",
    },
  },
  bug_fix: {
    content: {
      type: "bug_fix",
      prompt: "This should print 1 to 3. Fix it.",
      codeSnippet: "for i in range(3):\n    print(i)",
      bugLines: [1],
      fixes: ["for i in range(1, 4):\n    print(i)"],
    },
    correct: {
      kind: "code_fix",
      selectedLines: [1],
      code: "for i in range(1, 4):\n    print(i)\n",
    },
    wrong: { kind: "code_fix", selectedLines: [2], code: "for i in range(1, 4):\n    print(i)" },
  },
};

/**
 * Every string an answer key holds, to make sure none of it reaches play before answering. Line
 * ids are not secret (play must show the lines), only their order: that is checked separately.
 */
function answerStrings(key: unknown): string[] {
  if (typeof key === "string") return [key];
  if (Array.isArray(key)) return key.flatMap(answerStrings);
  if (key && typeof key === "object") {
    return Object.entries(key).flatMap(([k, v]) =>
      k === "kind" || k === "lineIds" || k === "alternatives" ? [] : answerStrings(v),
    );
  }
  return [];
}

describe("exercise-type registry", () => {
  it("defines every type exactly once, under its own name", () => {
    expect(Object.keys(EXERCISE_TYPES).sort()).toEqual([...QUESTION_TYPES].sort());
    for (const type of QUESTION_TYPES) expect(EXERCISE_TYPES[type].type).toBe(type);
  });

  it("is the source of the database enum, the labels and the graders", () => {
    expect(questionTypeEnum.enumValues).toEqual([...QUESTION_TYPES]);
    expect(Object.keys(TYPE_LABELS).sort()).toEqual([...QUESTION_TYPES].sort());
    expect(Object.keys(GRADERS).sort()).toEqual([...QUESTION_TYPES].sort());
  });

  describe.each(QUESTION_TYPES)("%s", (type) => {
    const example = EXAMPLES[type];
    const content = questionContentSchema.parse(example.content);
    const revision = exerciseType(type).toRevision(content as never);

    it("validates its content and maps it to revision columns and back", () => {
      expect(revision.type).toBe(type);
      expect(exerciseType(type).exerciseSchema.parse(revision.exercise)).toEqual(revision.exercise);
      const back = questionContentSchema.parse(exerciseType(type).toContentInput(revision));
      // Compared as stored: omitted optional text comes back as null, which is the same column.
      expect(exerciseType(type).toRevision(back as never)).toEqual(revision);
    });

    it("is supported by the content checks and the eval format", () => {
      expect(checkSupportedType(type).result).toBe("pass");
      const parsed = evalCaseSchema.safeParse({
        id: `registry.${type}`,
        task: "explanation",
        kind: "draft",
        draftNotes: "registry test",
        input: {
          question: {
            type: revision.type,
            prompt: revision.prompt,
            codeSnippet: revision.codeSnippet,
            options: revision.options,
            answerKey: revision.answerKey,
            explanation: revision.explanation,
          },
        },
        expected: { rubric: ["x"] },
      });
      // Only the type list matters here: the case is refused for other reasons, never its type.
      const typeIssue = parsed.success
        ? undefined
        : parsed.error.issues.find((i) => i.path.join(".").endsWith("question.type"));
      expect(typeIssue).toBeUndefined();
    });

    it("accepts its own response shape and refuses another", () => {
      expect(responseSchema.parse(example.correct)).toEqual(example.correct);
      expect(responseProblem(revision, example.correct)).toBeNull();
      const other: QuestionResponse =
        example.correct.kind === "text"
          ? { kind: "options", selectedOptionIds: ["a"] }
          : { kind: "text", text: "x" };
      expect(responseProblem(revision, other)).toEqual(expect.any(String));
    });

    it("grades a correct and a wrong answer on the server", () => {
      expect(gradeResponse(revision, example.correct)).toBe("correct");
      expect(gradeResponse(revision, example.wrong)).toBe("incorrect");
      expect(
        gradeResponse({ ...revision, answerKey: { kind: "unresolved" } }, example.correct),
      ).toBe("uncertain");
    });

    it("never puts the answer in what play shows before answering", () => {
      const extras = playExtras(revision, { seed: "session:question:1" });
      const shown = JSON.stringify(extras);
      for (const secret of answerStrings(revision.answerKey)) {
        expect(shown).not.toContain(JSON.stringify(secret));
      }
      const key = revision.answerKey;
      if (key.kind === "order") {
        // Not the solution order, no indents, and nothing marking which lines are distractors.
        const lines = (extras.parsons as { lines: { id: string }[] }).lines.map((l) => l.id);
        expect(lines).not.toEqual(key.lineIds);
        expect(shown).not.toMatch(/indent"|distractor/i);
      }
    });
  });
});
