import { Fragment, type ReactNode } from "react";
import { responseKindOf } from "@/lib/exercise-types";
import { CodeBlock } from "../code/CodeBlock";
import { ExplainMistake } from "./ExplainMistake";
import { AuthorNotes } from "./AuthorNotes";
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
  if (response.kind === "code_run" || response.kind === "code_fix") return response.code;
  return response.text;
}

const lineNumbers = (lines: number[]) => `Line${lines.length === 1 ? "" : "s"} ${lines.join(", ")}`;

/** What is said about an answer of code, beside the code itself. */
export function responseNote(response: PlayResponse): string | undefined {
  if (response.kind === "code_run") {
    const passed = response.results.filter((r) => r.passed).length;
    return `${passed} of ${response.results.length} tests passed (checked in your browser)`;
  }
  if (response.kind === "code_fix" && response.selectedLines?.length) {
    return lineNumbers(response.selectedLines);
  }
  return undefined;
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
  if (answer.kind === "code_fix") return answer.fixes[0] ?? "";
  return "No correct answer has been set.";
}

type Answered = Extract<PlayItem, { status: "answered" }>;

/** Whether an answer's line breaks or spacing are part of it, so a plain sentence would lose them. */
const keepsLines = (text: string) => /\n|^[ \t]|[ \t]{2}|\t/.test(text.trimEnd());

/**
 * An answer after its label. Output and code over several lines, or with spacing of their own,
 * are set as a block so the lines can be seen; anything else stays on the label's line.
 */
function ShownAnswer({
  label,
  note,
  texts,
  language,
}: {
  label: ReactNode;
  note?: string;
  /** The answer, or each of the answers that would do. */
  texts: string[];
  /** For highlighting; null for text that is not code. */
  language: string | null;
}) {
  if (!texts.some(keepsLines)) {
    return (
      <p className="small">
        {label} {note ? `${note}: ` : null}
        {texts.join(" or ")}
      </p>
    );
  }
  return (
    <div className="small stack-sm">
      <p>
        {label} {note}
      </p>
      {texts.map((text, i) => (
        <Fragment key={i}>
          {i > 0 ? <p>or</p> : null}
          <CodeBlock code={text.trimEnd()} language={language} />
        </Fragment>
      ))}
    </div>
  );
}

/** Which kinds of answer are code, to be highlighted as the course's language. */
const CODE_ANSWERS = new Set(["order", "code_run", "code_fix", "reference"]);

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
          const languageOf = (kind: string) => (CODE_ANSWERS.has(kind) ? language : null);
          const given = (label: ReactNode, response: PlayResponse) => (
            <ShownAnswer
              label={label}
              note={responseNote(response)}
              texts={[describeResponse(question, response)]}
              language={languageOf(response.kind)}
            />
          );
          const correct = result.correctAnswer;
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
              {given(
                <>
                  <span aria-label={result.outcome}>{mark(result.outcome)}</span> Your answer:
                </>,
                result.response,
              )}
              {result.mistake ? <MistakeNote mistake={result.mistake} question={question} /> : null}
              <AuthorNotes notes={result.notes} question={question} />
              {result.outcome !== "correct" ? (
                <ExplainMistake attemptId={result.attemptId} />
              ) : null}
              {retry
                ? given(
                    <>
                      <span aria-label={retry.result.outcome}>{mark(retry.result.outcome)}</span>{" "}
                      Second try:
                    </>,
                    retry.result.response,
                  )
                : null}
              {retry?.result.mistake ? (
                <MistakeNote mistake={retry.result.mistake} question={question} />
              ) : null}
              {retry ? <AuthorNotes notes={retry.result.notes} question={question} /> : null}
              {retry && retry.result.outcome !== "correct" ? (
                <ExplainMistake attemptId={retry.result.attemptId} />
              ) : null}
              {correct ? (
                <ShownAnswer
                  label={<strong>Correct answer:</strong>}
                  note={correct.kind === "code_fix" ? lineNumbers(correct.bugLines) : undefined}
                  // Alternatives of several lines are set apart, not run together with "or".
                  texts={
                    correct.kind === "text" && correct.accepted.some(keepsLines)
                      ? correct.accepted
                      : [describeCorrect(question, correct)]
                  }
                  language={languageOf(correct.kind)}
                />
              ) : null}
              {result.explanation ? <p className="small muted">{result.explanation}</p> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
