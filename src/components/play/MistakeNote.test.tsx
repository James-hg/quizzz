// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { PlayItem, PlayQuestion } from "@/lib/client/types";
import { MISTAKE_KINDS, type Mistake } from "@/lib/mistake";
import { MistakeNote, mistakeSentences } from "./MistakeNote";
import { ResultsReview } from "./review";
import { result, session } from "./test-helpers";

afterEach(cleanup);

const question = session().current!;

const examples: { [K in Mistake["kind"]]: [Extract<Mistake, { kind: K }>, string] } = {
  wrong_choice: [
    { kind: "wrong_choice", optionId: "a" },
    "You picked “A”. That is not the right choice.",
  ],
  wrong_choices: [
    { kind: "wrong_choices", several: true, wrongOptionIds: ["a"], missed: 1 },
    "You picked 1 wrong choice: “A”. You missed 1 correct choice.",
  ],
  output_line: [
    { kind: "output_line", line: 2, lengthDiffers: true, missing: 1, extra: 0 },
    "Line 2 is the first line that differs. Your answer has 1 line too few.",
  ],
  output_length: [
    { kind: "output_length", missing: 0, extra: 2 },
    "Your answer has 2 lines too many.",
  ],
  capitals_or_spacing: [
    { kind: "capitals_or_spacing", differs: "both", line: 3 },
    "Only the capitals and spacing differ. The first difference is on line 3.",
  ],
  wrong_blanks: [{ kind: "wrong_blanks", blanks: [1, 3], total: 3 }, "Blanks 1 and 3 are wrong."],
  extra_line: [
    { kind: "extra_line", line: 4 },
    "Line 4 of your answer does not belong in the program.",
  ],
  line_order: [
    { kind: "line_order", line: 2, missing: 1 },
    "Line 2 of your answer is the first one out of place. 1 line is also missing.",
  ],
  missing_lines: [{ kind: "missing_lines", missing: 2 }, "2 lines are missing from your answer."],
  indentation: [
    { kind: "indentation", line: 3 },
    "Only the indentation is wrong, first on line 3 of your answer.",
  ],
  wrong_line: [
    { kind: "wrong_line", lines: [1], unchanged: true },
    "Line 1 is not the line with the bug. The program is also the same as before.",
  ],
  unchanged_code: [
    { kind: "unchanged_code" },
    "The program is the same as before. Change it to fix the bug.",
  ],
  unlisted_fix: [
    { kind: "unlisted_fix", lines: [3] },
    "You picked the right line. Your fix is not one of the listed fixes, so it could not be checked.",
  ],
  failing_test: [
    {
      kind: "failing_test",
      name: "adds",
      input: "add(1, 2)",
      expected: "3",
      got: "",
      shortened: false,
      problem: null,
    },
    "The first test that failed is “adds”.",
  ],
};

describe("MistakeNote", () => {
  it.each(MISTAKE_KINDS)("puts %s into words", (kind) => {
    const [mistake, sentences] = examples[kind];
    expect(mistakeSentences(mistake, question).join(" ")).toBe(sentences);
  });

  const failed = examples.failing_test[0];
  const retry: [Mistake, string][] = [
    [{ kind: "wrong_choices", several: false }, "One choice needs to change."],
    [{ kind: "wrong_choices", several: true }, "More than one choice needs to change."],
    [{ kind: "output_length" }, "The number of lines is wrong."],
    [
      { kind: "output_line", line: 1, lengthDiffers: true },
      "Line 1 is the first line that differs. The number of lines is wrong.",
    ],
    [{ kind: "line_order" }, "Some lines are out of order."],
    [{ kind: "missing_lines" }, "Some lines are missing from your answer."],
    [{ kind: "indentation" }, "Check the indentation of your lines."],
    [
      { ...failed, got: null, problem: "timeout" },
      "The first test that failed is “adds”. Your code took too long to finish.",
    ],
    [
      { ...failed, got: null, problem: "error" },
      "The first test that failed is “adds”. Your code stopped with an error.",
    ],
  ];

  it.each(retry)("says less when less is known: %j", (mistake, sentences) => {
    expect(mistakeSentences(mistake, question).join(" ")).toBe(sentences);
  });

  it("marks output that was shortened, and shows it as plain text", () => {
    render(
      <MistakeNote
        mistake={{ ...failed, got: "<b>long</b>", shortened: true }}
        question={question}
      />,
    );
    expect(screen.getByText("You got (shortened):")).toBeInTheDocument();
    expect(screen.getByText("<b>long</b>")).toBeInTheDocument();
  });

  it("labels each value, and says when there is nothing", () => {
    render(<MistakeNote mistake={examples.failing_test[0]} question={question} />);
    const terms = screen.getAllByRole("term").map((t) => t.textContent);
    expect(terms).toEqual(["Input:", "Expected:", "You got:"]);
    const values = screen.getAllByRole("definition").map((d) => d.textContent);
    expect(values).toEqual(["add(1, 2)", "3", "(nothing)"]);
  });

  it("is shown in the results review, for the first try and the retry", () => {
    const answered = (pass: 1 | 2, q: PlayQuestion): PlayItem => ({
      questionId: q.questionId,
      position: pass - 1,
      pass,
      status: "answered",
      question: q,
      result: {
        ...result("incorrect"),
        pass,
        mistake: { kind: "wrong_choice", optionId: pass === 1 ? "a" : "b" },
      },
    });
    render(<ResultsReview items={[answered(1, question), answered(2, question)]} />);
    expect(screen.getByText("You picked “A”.", { exact: false })).toBeInTheDocument();
    expect(screen.getByText("You picked “B”.", { exact: false })).toBeInTheDocument();
  });
});
