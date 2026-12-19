import { describe, expect, it } from "vitest";
import { questionContentSchema } from "@/lib/schemas";
import { gradeResponse } from "@/server/grading";
import { answerPhrases, leaksAnswer } from "@/server/tutor/leak";
import { codeLines, normalizeCode } from "./bug-fix";
import { exerciseType } from "./index";

const BUGGY = "if x = 3:\n    print('three')";
const FIXED = "if x == 3:\n    print('three')";

function revisionOf(content: Record<string, unknown> = {}) {
  const parsed = questionContentSchema.parse({
    type: "bug_fix",
    prompt: "Fix the comparison.",
    codeSnippet: BUGGY,
    bugLines: [1],
    fixes: [FIXED],
    ...content,
  });
  return exerciseType("bug_fix").toRevision(parsed as never);
}

describe("normalizeCode", () => {
  it("ignores line endings, trailing spaces, blank lines and repeated inner spaces", () => {
    expect(normalizeCode("a  =  1   \r\n\r\nprint(a)\n\n", false)).toBe("a = 1\nprint(a)");
  });
  it("keeps leading indentation (tabs as four spaces) unless told to ignore it", () => {
    expect(normalizeCode("if a:\n\tb()", false)).toBe("if a:\n    b()");
    expect(normalizeCode("if (a) {\n      b();\n}", true)).toBe("if (a) {\nb();\n}");
  });
  it("counts lines from 1 the way play shows them", () => {
    expect(codeLines("a\r\nb\n\n")).toEqual(["a", "b"]);
  });
});

describe("bug_fix content", () => {
  it("refuses a wrong line past the end of the code", () => {
    const res = questionContentSchema.safeParse({
      type: "bug_fix",
      prompt: "p",
      codeSnippet: BUGGY,
      bugLines: [3],
      fixes: [FIXED],
    });
    expect(res.success).toBe(false);
  });
  it("refuses a fix that is the buggy code again", () => {
    const res = questionContentSchema.safeParse({
      type: "bug_fix",
      prompt: "p",
      codeSnippet: BUGGY,
      bugLines: [1],
      fixes: [`${BUGGY}\n`],
    });
    expect(res.success).toBe(false);
  });
  it("keeps the answer in the key and only the line-picking setting for play", () => {
    const revision = revisionOf({ askForLine: false });
    expect(revision.exercise).toEqual({ askForLine: false });
    expect(exerciseType("bug_fix").playExtras(revision)).toEqual({
      bugFix: { askForLine: false },
    });
    expect(revision.answerKey).toMatchObject({ kind: "code_fix", bugLines: [1], fixes: [FIXED] });
  });
  it("round-trips through the editor's content input", () => {
    const revision = revisionOf({ fixes: [FIXED, "if 3 == x:\n    print('three')"] });
    const input = exerciseType("bug_fix").toContentInput(revision);
    expect(questionContentSchema.parse(input)).toMatchObject({
      bugLines: [1],
      fixes: [FIXED, "if 3 == x:\n    print('three')"],
      askForLine: true,
    });
  });
});

describe("bug_fix grading", () => {
  const grade = (response: { selectedLines?: number[]; code: string }, content = {}) =>
    gradeResponse(revisionOf(content), { kind: "code_fix", ...response });

  it("accepts the right line with any listed fix", () => {
    const other = "if 3 == x:\n    print('three')";
    expect(grade({ selectedLines: [1], code: FIXED })).toBe("correct");
    expect(grade({ selectedLines: [1], code: other }, { fixes: [FIXED, other] })).toBe("correct");
  });
  it("marks a wrong or extra line wrong", () => {
    expect(grade({ selectedLines: [2], code: FIXED })).toBe("incorrect");
    expect(grade({ selectedLines: [1, 2], code: FIXED })).toBe("incorrect");
  });
  it("marks unchanged code wrong and an unlisted change uncertain", () => {
    expect(grade({ selectedLines: [1], code: BUGGY })).toBe("incorrect");
    expect(grade({ selectedLines: [1], code: "if x is 3:\n    print('three')" })).toBe("uncertain");
  });
});

describe("leak phrases for hints", () => {
  it("treat a corrected line as the answer, not the lines the bug shares with it", () => {
    const revision = revisionOf({
      codeSnippet: "for n in range(1, 3):\n    print(n)",
      fixes: ["for n in range(1, 4):\n    print(n)"],
    });
    expect(answerPhrases(revision.answerKey, []).phrases).toEqual(["for n in range 1 4"]);
    expect(leaksAnswer("Change it to for n in range(1, 4):", revision.answerKey, [])).toBe(true);
    expect(leaksAnswer("Look at the loop's end value.", revision.answerKey, [])).toBe(false);
  });
  it("cannot see a fix that only changes punctuation (WP-C8 adds a code-aware check)", () => {
    expect(answerPhrases(revisionOf().answerKey, []).phrases).toEqual([]);
  });
});
