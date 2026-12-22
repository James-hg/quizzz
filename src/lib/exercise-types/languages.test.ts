import { describe, expect, it } from "vitest";
import { CODE_LANGUAGES, highlightCode } from "@/lib/highlight";
import { questionContentSchema, type QuestionResponse } from "@/lib/schemas";
import { gradeResponse } from "@/server/grading";
import { isRunnableLanguage } from "./write-code";
import { exerciseType, QUESTION_TYPES, type QuestionType } from "./index";

/**
 * WP-C2: every exercise type works with code in every course language. One trace program per
 * language, each printing the same thing, so the expected answers are shared.
 */
const PROGRAMS: Record<(typeof CODE_LANGUAGES)[number], string> = {
  python: "x = 2\nfor i in range(3):\n    x = x + i\nprint(x)",
  java: "int x = 2;\nfor (int i = 0; i < 3; i++) {\n  x = x + i;\n}\nSystem.out.println(x);",
  c: 'int x = 2;\nfor (int i = 0; i < 3; i++) {\n  x = x + i;\n}\nprintf("%d\\n", x);',
  cpp: "int x = 2;\nfor (int i = 0; i < 3; i++) {\n  x = x + i;\n}\nstd::cout << x << std::endl;",
  javascript: "let x = 2;\nfor (let i = 0; i < 3; i++) {\n  x = x + i;\n}\nconsole.log(x);",
};

/** A question of each type about the program, with a right and a wrong answer. */
function questionFor(
  type: QuestionType,
  code: string,
  language: (typeof CODE_LANGUAGES)[number],
): { content: unknown; right: QuestionResponse; wrong: QuestionResponse } {
  const base = { type, codeSnippet: code };
  switch (type) {
    case "mcq_single":
      return {
        content: {
          ...base,
          prompt: "What does it print?",
          options: [
            { id: "a", text: "5" },
            { id: "b", text: "8" },
          ],
          correctOptionIds: ["a"],
        },
        right: { kind: "options", selectedOptionIds: ["a"] },
        wrong: { kind: "options", selectedOptionIds: ["b"] },
      };
    case "mcq_multi":
      return {
        content: {
          ...base,
          prompt: "Which values does i take?",
          options: [
            { id: "a", text: "0" },
            { id: "b", text: "2" },
            { id: "c", text: "3" },
          ],
          correctOptionIds: ["a", "b"],
        },
        right: { kind: "options", selectedOptionIds: ["b", "a"] },
        wrong: { kind: "options", selectedOptionIds: ["a", "c"] },
      };
    case "short_answer":
      return {
        content: { ...base, prompt: "What is x after the loop?", accepted: ["5"] },
        right: { kind: "text", text: " 5 " },
        wrong: { kind: "text", text: "8" },
      };
    case "fill_blank":
      return {
        content: {
          ...base,
          prompt: "The loop runs ___ times.",
          blanks: [["3", "three"]],
        },
        right: { kind: "blanks", values: ["three"] },
        wrong: { kind: "blanks", values: ["2"] },
      };
    case "output_prediction":
      return {
        content: { ...base, prompt: "What does it print?", accepted: ["5"] },
        right: { kind: "text", text: "5\n" },
        wrong: { kind: "text", text: "5 8" },
      };
    case "parsons": {
      // The program's own lines, in order, as the solution; the snippet is shown for context.
      const lines = code.split("\n").map((text, i) => ({
        id: `l${(i * 7 + 3) % 97}`,
        text: text.trim(),
        indent: text.length - text.trimStart().length > 0 ? 1 : 0,
      }));
      const ids = lines.map((l) => l.id);
      return {
        content: {
          ...base,
          prompt: "Put the lines in order.",
          lines,
        },
        right: { kind: "order", lineIds: ids, indents: lines.map((l) => l.indent) },
        wrong: { kind: "order", lineIds: [...ids].reverse(), indents: lines.map((l) => l.indent) },
      };
    }
    case "write_code": {
      // Every language can be saved; Python, JavaScript and C are checked in the runner.
      const runnable = isRunnableLanguage(language);
      return {
        content: {
          ...base,
          prompt: "Write the program so it prints the final value of x.",
          language,
          starterCode: "",
          solution: code,
          tests: [{ id: "t1", name: "prints 5", kind: "io", expected: "5" }],
          ...(runnable ? { referenceCheck: { passedTestIds: ["t1"], runnerVersion: "test" } } : {}),
        },
        right: {
          kind: "code_run",
          code,
          results: [{ testId: "t1", passed: true }],
          runnerVersion: "test",
        },
        wrong: {
          kind: "code_run",
          code: "x = 0",
          results: [{ testId: "t1", passed: false }],
          runnerVersion: "test",
        },
      };
    }
    case "bug_fix": {
      // The bug: the loop runs one time too few (3 becomes 2). The fix puts the 3 back.
      const buggy = code.replace("< 3", "< 2").replace("range(3)", "range(2)");
      const line = buggy.split("\n").findIndex((l) => /< 2|range\(2\)/.test(l)) + 1;
      return {
        content: {
          ...base,
          codeSnippet: buggy,
          prompt: "The loop should run three times. Fix it.",
          bugLines: [line],
          fixes: [code],
        },
        right: { kind: "code_fix", selectedLines: [line], code },
        wrong: { kind: "code_fix", selectedLines: [line], code: buggy },
      };
    }
  }
}

describe.each(CODE_LANGUAGES)("%s", (language) => {
  const code = PROGRAMS[language];

  it("highlights the program", () => {
    expect(highlightCode(code, language)).toContain('class="hljs-keyword"');
  });

  it.each(QUESTION_TYPES)("works as a %s question", (type) => {
    const { content, right, wrong } = questionFor(type, code, language);
    const parsed = questionContentSchema.parse(content);
    const revision = exerciseType(type).toRevision(parsed as never);
    // The code is kept as written (find-the-bug questions show the buggy version of it).
    expect(revision.codeSnippet).toBe((content as { codeSnippet: string }).codeSnippet);
    expect(gradeResponse(revision, right)).toBe("correct");
    expect(gradeResponse(revision, wrong)).toBe("incorrect");
  });
});
