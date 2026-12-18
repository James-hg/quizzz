import { describe, expect, it } from "vitest";
import { questionContentSchema } from "@/lib/schemas";
import type { OwnerQuestionView } from "@/lib/client/types";
import { exerciseType } from "@/lib/exercise-types";
import { newLineId, parsonsFromQuestion, parsonsToInput, solutionLines } from "./parsons-draft";

describe("solutionLines", () => {
  it("turns indentation into levels for 2-space, 4-space and tab code", () => {
    const expected = [0, 1, 2, 1];
    for (const code of [
      "for i in x:\n  if i:\n    print(i)\n  pass",
      "for i in x:\n    if i:\n        print(i)\n    pass",
      "for i in x:\n\tif i:\n\t\tprint(i)\n\tpass",
    ]) {
      expect(solutionLines(code).map((l) => l.indent)).toEqual(expected);
    }
  });

  it("drops blank lines and trims the text", () => {
    expect(solutionLines("a\n\n   \n  b  ")).toEqual([
      { text: "a", indent: 0 },
      { text: "b", indent: 1 },
    ]);
  });
});

describe("newLineId", () => {
  it("gives short ids that never repeat in practice", () => {
    const ids = new Set(Array.from({ length: 500 }, newLineId));
    expect(ids.size).toBe(500);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{1,40}$/);
  });
});

describe("parsonsToInput and parsonsFromQuestion", () => {
  let n = 0;
  const ids = () => `id${++n}`;

  it("builds valid content, maps alternative orders, and reads it back", () => {
    const input = parsonsToInput(
      {
        solution: 'print("a")\nprint("b")\nprint("c")',
        distractors: "print(d)",
        indentMatters: false,
        alternatives: "2, 1, 3",
      },
      ids,
    );
    const content = questionContentSchema.parse({ type: "parsons", prompt: "x", ...input });
    const revision = exerciseType("parsons").toRevision(content as never);
    const view = {
      type: "parsons",
      answerKey: revision.answerKey,
      exercise: revision.exercise,
    } as unknown as OwnerQuestionView;

    expect(parsonsFromQuestion(view)).toEqual({
      solution: 'print("a")\nprint("b")\nprint("c")',
      distractors: "print(d)",
      indentMatters: false,
      alternatives: "2, 1, 3",
    });
  });

  it("reports a typo in an alternative instead of dropping it", () => {
    const input = parsonsToInput(
      { solution: "a\nb", distractors: "", indentMatters: true, alternatives: "2, 9" },
      ids,
    );
    expect(
      questionContentSchema.safeParse({ type: "parsons", prompt: "x", ...input }).success,
    ).toBe(false);
  });
});
