import { responseKindOf } from "@/lib/exercise-types";
import { CodeBlock } from "../code/CodeBlock";
import { MistakeNote } from "./MistakeNote";
import { countBlankMarkers, numberBlanks } from "@/lib/code";
import type { CorrectAnswer, PlayItem, PlayQuestion, PlayResponse } from "@/lib/client/types";

/** Parsons lines as code: each line's text at its indent level (four spaces per level). */
export function orderedLines(
  question: PlayQuestion,
  order: { lineIds: string[]; indents: number[] },
): string {
  const text = new Map((question.parsons?.lines ?? []).map((l) => [l.id, l.text]));
  return order.lineIds
    .map((id, i) => `${"    ".repeat(order.indents[i] ?? 0)}${text.get(id) ?? "?"}`)
    .join("\n");
}

/** The student's own answer, in words. */
export function describeResponse(question: PlayQuestion, response: PlayResponse): string {
  if (response.kind === "options") {
    const texts = response.selectedOptionIds.map(
      (id) => question.options.find((o) => o.id === id)?.text ?? id,
    );
    return texts.join("; ") || "(nothing chosen)";
  }
  if (response.kind === "blanks") return response.values.join(" | ");
  if (response.kind === "order") return orderedLines(question, response) || "(no lines placed)";
  if (response.kind === "code_run") {
    const passed = response.results.filter((r) => r.passed).length;
    return `${passed} of ${response.results.length} tests passed (checked in your browser)\n${response.code}`;
  }
  if (response.kind === "code_fix") {
    const lines = response.selectedLines?.length
      ? `Line${response.selectedLines.length === 1 ? "" : "s"} ${response.selectedLines.join(", ")}\n`
      : "";
    return `${lines}${response.code}`;
  }
  return response.text;
}

/** The correct answer, in words. */
export function describeCorrect(question: PlayQuestion, answer: CorrectAnswer): string {
  if (answer.kind === "options") {
    return answer.correctOptionIds
      .map((id) => question.options.find((o) => o.id === id)?.text ?? id)
      .join("; ");
  }
  if (answer.kind === "text") return answer.accepted.join(" or ");
  if (answer.kind === "blanks") return answer.blanks.map((alts) => alts.join(" or ")).join(" | ");
  if (answer.kind === "order") return orderedLines(question, answer);
  if (answer.kind === "reference") return answer.solution;
  if (answer.kind === "code_fix") {
    const n = answer.bugLines.length;
    return `Line${n === 1 ? "" : "s"} ${answer.bugLines.join(", ")}\n${answer.fixes[0] ?? ""}`;
  }
  return "No correct answer has been set.";
}

type Answered = Extract<PlayItem, { status: "answered" }>;

const mark = (outcome?: string) =>
  outcome === "correct" ? "✓" : outcome === "incorrect" ? "✗" : "?";

/**
 * Every answer of a finished session with its correct answer: the reason to hold results back
 * until the end. A retry is shown under its first try.
 */
export function ResultsReview({
  items,
  language = null,
}: {
  items: PlayItem[];
  /** The course language, for code highlighting. */
  language?: string | null;
}) {
  const answered = items.filter(
    (i): i is Answered => i.status === "answered" && Boolean(i.question),
  );
  const first = answered.filter((i) => i.pass === 1);
  if (first.length === 0) return null;
  const retryOf = new Map(answered.filter((i) => i.pass === 2).map((i) => [i.questionId, i]));

  return (
    <section aria-labelledby="review-heading" className="stack-sm">
      <h2 id="review-heading">Review your answers</h2>
      <ol className="list" aria-label="Answers">
        {first.map((item) => {
          const question = item.question!;
          const retry = retryOf.get(item.questionId);
          const result = item.result;
          const blanks = responseKindOf(question.type) === "blanks";
          return (
            <li key={item.questionId} className="stack-sm">
              <p>
                <strong>{blanks ? numberBlanks(question.prompt) : question.prompt}</strong>
              </p>
              {question.image ? (
                // eslint-disable-next-line @next/next/no-img-element -- an authenticated API route
                <img className="question-image" src={question.image.url} alt={question.image.alt} />
              ) : null}
              {question.codeSnippet ? (
                <CodeBlock
                  code={question.codeSnippet}
                  language={language}
                  numberedBlanks={blanks}
                  firstBlank={countBlankMarkers(question.prompt) + 1}
                />
              ) : null}
              <p className="small">
                <span aria-label={result.outcome}>{mark(result.outcome)}</span> Your answer:{" "}
                {describeResponse(question, result.response)}
              </p>
              {result.mistake ? <MistakeNote mistake={result.mistake} question={question} /> : null}
              {retry ? (
                <p className="small">
                  <span aria-label={retry.result.outcome}>{mark(retry.result.outcome)}</span> Second
                  try: {describeResponse(question, retry.result.response)}
                </p>
              ) : null}
              {retry?.result.mistake ? (
                <MistakeNote mistake={retry.result.mistake} question={question} />
              ) : null}
              {result.correctAnswer ? (
                <p className="small">
                  <strong>Correct answer:</strong> {describeCorrect(question, result.correctAnswer)}
                </p>
              ) : null}
              {result.explanation ? <p className="small muted">{result.explanation}</p> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
