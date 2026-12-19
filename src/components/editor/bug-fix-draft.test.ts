import { describe, expect, it } from "vitest";
import type { OwnerQuestionView } from "@/lib/client/types";
import { bugFixFromQuestion, bugFixToInput, parseLineNumbers } from "./bug-fix-draft";
import { emptyDraft, validateDraft } from "./draft";

describe("find-the-bug drafts", () => {
  it("reads line numbers separated by commas or spaces, flagging anything else", () => {
    expect(parseLineNumbers("3, 5 7")).toEqual([3, 5, 7]);
    expect(parseLineNumbers("3, x")[1]).toBeNaN();
  });

  it("drops empty extra fixes when saving", () => {
    expect(
      bugFixToInput({
        bugLines: "2",
        fixes: ["a", " "],
        askForLine: true,
        ignoreIndentation: false,
      }),
    ).toEqual({ bugLines: [2], fixes: ["a"], askForLine: true, ignoreIndentation: false });
  });

  it("loads an existing question back into the form", () => {
    const q = {
      answerKey: { kind: "code_fix", bugLines: [2, 4], fixes: ["f"], ignoreIndentation: true },
      exercise: { askForLine: false },
    } as unknown as OwnerQuestionView;
    expect(bugFixFromQuestion(q)).toEqual({
      bugLines: "2, 4",
      fixes: ["f"],
      askForLine: false,
      ignoreIndentation: true,
    });
  });

  it("explains the common mistakes in plain words", () => {
    const draft = { ...emptyDraft("bug_fix"), prompt: "Fix it." };
    const noCode = validateDraft(draft);
    expect(noCode.ok ? null : noCode.errors.bugFix).toBe("Paste the buggy code in the Code box.");

    const withCode = { ...draft, codeSnippet: "a = 1\nprint(b)" };
    const noLine = validateDraft(withCode);
    expect(noLine.ok ? null : noLine.errors.bugFix).toBe("Say which line is wrong.");

    const tooFar = validateDraft({
      ...withCode,
      bugFix: { ...withCode.bugFix, bugLines: "5", fixes: ["a = 1\nprint(a)"] },
    });
    expect(tooFar.ok ? null : tooFar.errors.bugFix).toBe("the code has only 2 lines");

    const good = validateDraft({
      ...withCode,
      bugFix: { ...withCode.bugFix, bugLines: "2", fixes: ["a = 1\nprint(a)"] },
    });
    expect(good.ok).toBe(true);
  });
});
