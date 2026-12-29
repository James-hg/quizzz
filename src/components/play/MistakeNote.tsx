import type { PlayQuestion } from "@/lib/client/types";
import type { Mistake } from "@/lib/mistake";

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** "2", "2 and 4", "1, 2 and 4". */
function listOf(numbers: number[]): string {
  const last = numbers.at(-1);
  return numbers.length > 1 ? `${numbers.slice(0, -1).join(", ")} and ${last}` : String(last);
}

/** How many lines too few or too many; only that the number is wrong when it may not be said. */
function lineCount(missing: number | undefined, extra: number | undefined): string {
  if (missing) return `Your answer has ${count(missing, "line")} too few.`;
  if (extra) return `Your answer has ${count(extra, "line")} too many.`;
  return "The number of lines is wrong.";
}

const areMissing = (n: number) => `${count(n, "line")} ${n === 1 ? "is" : "are"}`;

/** The mistake in plain English, one sentence per thing to know. */
export function mistakeSentences(mistake: Mistake, question: PlayQuestion | null): string[] {
  const option = (id: string) => question?.options.find((o) => o.id === id)?.text ?? id;
  switch (mistake.kind) {
    case "wrong_choice":
      return [`You picked “${option(mistake.optionId)}”. That is not the right choice.`];
    case "wrong_choices": {
      if (mistake.wrongOptionIds === undefined || mistake.missed === undefined) {
        return [
          mistake.several ? "More than one choice needs to change." : "One choice needs to change.",
        ];
      }
      const picks = mistake.wrongOptionIds.map((id) => `“${option(id)}”`).join(", ");
      return [
        ...(mistake.wrongOptionIds.length
          ? [`You picked ${count(mistake.wrongOptionIds.length, "wrong choice")}: ${picks}.`]
          : []),
        ...(mistake.missed ? [`You missed ${count(mistake.missed, "correct choice")}.`] : []),
      ];
    }
    case "output_line":
      return [
        `Line ${mistake.line} is the first line that differs.`,
        ...(mistake.lengthDiffers ? [lineCount(mistake.missing, mistake.extra)] : []),
      ];
    case "output_length":
      return [lineCount(mistake.missing, mistake.extra)];
    case "capitals_or_spacing": {
      const what = { capitals: "capitals", spacing: "spacing", both: "capitals and spacing" }[
        mistake.differs
      ];
      const where = mistake.line ? ` The first difference is on line ${mistake.line}.` : "";
      return [`Only the ${what} ${mistake.differs === "spacing" ? "differs" : "differ"}.${where}`];
    }
    case "wrong_blanks":
      if (mistake.blanks.length === mistake.total && mistake.total > 1) {
        return [`All ${mistake.total} blanks are wrong.`];
      }
      return [
        `${mistake.blanks.length === 1 ? "Blank" : "Blanks"} ${listOf(mistake.blanks)} ${mistake.blanks.length === 1 ? "is" : "are"} wrong.`,
      ];
    case "extra_line":
      return [`Line ${mistake.line} of your answer does not belong in the program.`];
    case "line_order":
      return [
        mistake.line
          ? `Line ${mistake.line} of your answer is the first one out of place.`
          : "Some lines are out of order.",
        ...(mistake.missing ? [`${areMissing(mistake.missing)} also missing.`] : []),
      ];
    case "missing_lines":
      return [
        mistake.missing
          ? `${areMissing(mistake.missing)} missing from your answer.`
          : "Some lines are missing from your answer.",
      ];
    case "indentation":
      return [
        mistake.line
          ? `Only the indentation is wrong, first on line ${mistake.line} of your answer.`
          : "Check the indentation of your lines.",
      ];
    case "wrong_line": {
      const one = mistake.lines.length === 1;
      return [
        one
          ? `Line ${mistake.lines[0]} is not the line with the bug.`
          : `Lines ${listOf(mistake.lines)} are not the right set of lines with the bug.`,
        ...(mistake.unchanged ? ["The program is also the same as before."] : []),
      ];
    }
    case "unchanged_code":
      return ["The program is the same as before. Change it to fix the bug."];
    case "unlisted_fix":
      return [
        mistake.lines.length
          ? `You picked the right ${mistake.lines.length === 1 ? "line" : "lines"}.`
          : "You changed the program.",
        "Your fix is not one of the listed fixes, so it could not be checked.",
      ];
    case "failing_test":
      return [
        `The first test that failed is “${mistake.name}”.`,
        ...(mistake.problem === "error" ? ["Your code stopped with an error."] : []),
        ...(mistake.problem === "timeout" ? ["Your code took too long to finish."] : []),
      ];
  }
}

/** The values that go with a mistake: what was expected and what the student's answer gave. */
function mistakeValues(mistake: Mistake): [label: string, value: string][] {
  if (mistake.kind === "output_line") {
    return mistake.expected === undefined || mistake.got === undefined
      ? []
      : [
          ["Expected", mistake.expected],
          ["You wrote", mistake.got],
        ];
  }
  if (mistake.kind === "failing_test") {
    return [
      ["Input", mistake.input],
      ["Expected", mistake.expected],
      // A program that did not finish has no output to compare.
      ...(mistake.got === null || mistake.problem
        ? []
        : [[mistake.shortened ? "You got (shortened)" : "You got", mistake.got] as const]),
    ] as [string, string][];
  }
  return [];
}

export function MistakeNote({
  mistake,
  question,
}: {
  mistake: Mistake;
  question: PlayQuestion | null;
}) {
  const sentences = mistakeSentences(mistake, question);
  if (sentences.length === 0) return null;
  const values = mistakeValues(mistake);
  return (
    <div className="small stack-sm">
      <p>
        <strong>What to look at:</strong> {sentences.join(" ")}
      </p>
      {values.length ? (
        <dl className="mistake-values">
          {values.map(([label, value]) => (
            <div key={label}>
              <dt>{label}:</dt>
              <dd className="mono">{value === "" ? "(nothing)" : value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
