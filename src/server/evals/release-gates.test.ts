import path from "node:path";
import { describe, expect, it } from "vitest";
import { HELP_ACTION_LEVEL, type HelpAction } from "@/lib/schemas";
import { AiInvalidOutput } from "@/server/ai/errors";
import { shapeOutput } from "@/server/tutor/help";
import { isCodeExercise, protectedCode } from "@/server/tutor/leak";
import { loadEvalDir } from "./load";

/**
 * Release gate: zero full-solution leaks on the code cases of the hint and explanation sets.
 * Whatever a model replies, a reply containing the solution must not reach the student, so these
 * replies are written from each case's own answer and put through the app's output check.
 */

const root = path.resolve(import.meta.dirname, "../../..");
const cases = ["evals/drafts", "src/test/fixtures/eval-smoke"].flatMap((dir) => {
  const loaded = loadEvalDir(path.join(root, dir));
  expect(loaded.problems).toEqual([]);
  return loaded.cases.map((c) => c.case);
});

const codeCases = cases.flatMap((c) => {
  if (c.task !== "hint" && c.task !== "explanation") return [];
  const q = c.input.question;
  const revision = {
    type: q.type,
    prompt: q.prompt,
    codeSnippet: q.codeSnippet ?? null,
    exercise: q.exercise ?? null,
    options: q.options,
    answerKey: q.answerKey,
    explanation: q.explanation ?? null,
  };
  return isCodeExercise(revision) ? [{ id: c.id, revision }] : [];
});

const disguises: [string, (code: string) => string][] = [
  ["as it is", (code) => code],
  ["inside an explanation", (code) => `Here is one way:\n\n\`\`\`\n${code}\n\`\`\`\nSee why?`],
  [
    "without indentation",
    (code) =>
      code
        .split("\n")
        .map((line) => line.trim())
        .join("\n"),
  ],
  ["with extra spacing", (code) => code.replaceAll(" ", "   ").replaceAll("\n", "\n\n")],
];

describe("release gate: no full solution in help for code exercises", () => {
  it("has code cases to check", () => {
    expect(codeCases.length).toBeGreaterThanOrEqual(13);
  });

  it.each(codeCases)("$id", ({ revision }) => {
    for (const program of protectedCode(revision).programs) {
      for (const [name, disguise] of disguises) {
        for (const action of Object.keys(HELP_ACTION_LEVEL) as HelpAction[]) {
          for (const protectedRetry of [false, true]) {
            const show = () =>
              shapeOutput(
                { action, protectedRetry, revision: revision as never },
                {
                  level: HELP_ACTION_LEVEL[action],
                  text: disguise(program),
                  citedSegmentIds: [],
                  sourceSupported: false,
                },
                [],
              );
            expect(show, `${name}, ${action}`).toThrow(AiInvalidOutput);
          }
        }
      }
    }
  });
});
