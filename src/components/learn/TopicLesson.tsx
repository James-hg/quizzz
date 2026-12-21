"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { PlayQuestion } from "@/lib/client/types";
import { responseKindOf } from "@/lib/exercise-types";
import type { PredictionInput } from "@/lib/schemas";
import type { LessonView } from "@/server/lessons/service";
import { CodeBlock } from "../code/CodeBlock";
import { Alert } from "../ui/Alert";
import { WalkThroughButton } from "./WalkThroughButton";

type Prediction = LessonView["predictions"][number];
type Question = PlayQuestion;
type Response = Extract<PredictionInput, { answer: "predicted" }>["response"];

/** The student's answer in words, from what was saved. */
function describe(question: Question, response: Response | null): string {
  if (!response) return "";
  if (response.kind === "options") {
    return question.options
      .filter((o) => response.selectedOptionIds.includes(o.id))
      .map((o) => o.text)
      .join(", ");
  }
  if (response.kind === "text") return response.text;
  if (response.kind === "blanks") return response.values.join(", ");
  return "";
}

function describeAnswer(question: Question, resolution: NonNullable<Prediction["resolution"]>) {
  const answer = resolution.correctAnswer;
  if (answer.kind === "options") {
    return question.options
      .filter((o) => answer.correctOptionIds.includes(o.id))
      .map((o) => o.text)
      .join(", ");
  }
  if (answer.kind === "text") return answer.accepted.join(" or ");
  if (answer.kind === "blanks") return answer.blanks.map((b) => b.join(" or ")).join(", ");
  return "";
}

function QuestionText({ question, language }: { question: Question; language: string | null }) {
  return (
    <>
      <p className="question-prompt">{question.prompt}</p>
      {question.image ? (
        // eslint-disable-next-line @next/next/no-img-element -- an authenticated API route
        <img className="question-image" src={question.image.url} alt={question.image.alt} />
      ) : null}
      {question.codeSnippet ? <CodeBlock code={question.codeSnippet} language={language} /> : null}
    </>
  );
}

function PredictionCard({
  prediction,
  number,
  language,
  busy,
  onSubmit,
}: {
  prediction: Prediction;
  number: number;
  language: string | null;
  busy: boolean;
  onSubmit: (input: PredictionInput) => void;
}) {
  const question: Question = prediction.question;
  const kind = responseKindOf(question.type);
  const [selected, setSelected] = useState<string[]>([]);
  const [text, setText] = useState("");
  const [blanks, setBlanks] = useState<string[]>(() => Array(question.blankCount ?? 1).fill(""));

  const response: Response | null =
    kind === "options"
      ? selected.length
        ? { kind: "options", selectedOptionIds: selected }
        : null
      : kind === "blanks"
        ? blanks.every((b) => b.trim())
          ? { kind: "blanks", values: blanks }
          : null
        : text.trim()
          ? { kind: "text", text }
          : null;

  if (prediction.answer) {
    return (
      <li className="card stack-sm">
        <QuestionText question={question} language={language} />
        <p className="small muted">
          {prediction.answer === "predicted"
            ? `Your prediction: ${describe(question, prediction.response)}`
            : prediction.answer === "unsure"
              ? "You said you do not know yet."
              : "Skipped."}
        </p>
      </li>
    );
  }
  return (
    <li className="card stack-sm">
      <form
        className="stack-sm"
        onSubmit={(e) => {
          e.preventDefault();
          if (response) onSubmit({ answer: "predicted", response });
        }}
      >
        <h2>Prediction {number}</h2>
        <QuestionText question={question} language={language} />
        {kind === "options" ? (
          <fieldset style={{ border: 0, padding: 0 }}>
            <legend className="small">
              {question.type === "mcq_multi" ? "Choose all that apply" : "Choose one"}
            </legend>
            <ul className="options">
              {question.options.map((o) => (
                <li key={o.id}>
                  <label className="option">
                    <input
                      type={question.type === "mcq_multi" ? "checkbox" : "radio"}
                      name={prediction.id}
                      checked={selected.includes(o.id)}
                      onChange={(e) =>
                        setSelected(
                          question.type !== "mcq_multi"
                            ? [o.id]
                            : e.target.checked
                              ? [...selected, o.id]
                              : selected.filter((id) => id !== o.id),
                        )
                      }
                    />
                    <span>{o.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        ) : kind === "blanks" ? (
          blanks.map((value, i) => (
            <label className="field" key={i}>
              <span>Blank {i + 1}</span>
              <input
                value={value}
                autoComplete="off"
                onChange={(e) => setBlanks(blanks.map((b, j) => (j === i ? e.target.value : b)))}
              />
            </label>
          ))
        ) : (
          <label className="field">
            <span>Your prediction</span>
            <textarea
              className="mono"
              rows={2}
              spellCheck={false}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={busy || !response}>
            Save prediction
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onSubmit({ answer: "unsure" })}
          >
            I don&apos;t know yet
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onSubmit({ answer: "skipped" })}
          >
            Skip
          </button>
        </div>
      </form>
    </li>
  );
}

export function TopicLesson({ initial }: { initial: LessonView }) {
  const router = useRouter();
  const [lesson, setLesson] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { language, phase } = lesson;

  async function send(path: string, init: { method?: string; body?: unknown }) {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ lesson: LessonView }>(`/api/lessons/${lesson.id}${path}`, init);
      setLesson(res.lesson);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function practise() {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: { id: string } }>("/api/sessions", {
        body: {
          courseId: lesson.courseId,
          mode: "learn",
          topicId: lesson.conceptId,
          timeBudgetMinutes: 10,
        },
      });
      router.push(`/sessions/${res.session.id}`);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }

  const open = lesson.predictions.filter((p) => p.answer !== "skipped" && !p.resolution);

  return (
    <div className="stack">
      {error ? <Alert>{error}</Alert> : null}
      {phase === "predicting" ? (
        <>
          <p>
            Guess before you read. Getting these wrong is expected, and it helps what comes next
            stick. Nothing here is scored.
          </p>
          <ol className="cards stack">
            {lesson.predictions.map((p, i) => (
              <PredictionCard
                key={p.id}
                prediction={p}
                number={i + 1}
                language={language}
                busy={busy}
                onSubmit={(body) => send(`/predictions/${p.id}`, { method: "PUT", body })}
              />
            ))}
          </ol>
        </>
      ) : (
        <>
          <section className="card stack-sm" aria-labelledby="material-heading">
            <h2 id="material-heading">From your material</h2>
            {lesson.material.length === 0 ? (
              <p className="muted">The linked passage is no longer available.</p>
            ) : null}
            {lesson.material.map((s) => (
              <figure key={s.id} className="stack-sm">
                <blockquote style={{ whiteSpace: "pre-wrap" }}>{s.text}</blockquote>
                <figcaption className="small muted">
                  {s.filename}
                  {s.location ? `, ${s.location}` : ""}
                </figcaption>
              </figure>
            ))}
          </section>
          <section className="stack-sm" aria-labelledby="check-heading">
            <h2 id="check-heading">Check your predictions</h2>
            <ol className="cards stack">
              {lesson.predictions.map((p) => (
                <li key={p.id} className="card stack-sm">
                  <QuestionText question={p.question} language={language} />
                  {p.answer === "predicted" ? (
                    <p className="small">Your prediction: {describe(p.question, p.response)}</p>
                  ) : null}
                  {p.resolution ? (
                    <div aria-live="polite" className="stack-sm">
                      <p>
                        <strong>Answer:</strong> {describeAnswer(p.question, p.resolution)}
                      </p>
                      {p.resolution.matched ? (
                        <p className="small muted">
                          {p.resolution.matched === "correct"
                            ? "Your prediction matched."
                            : "Your prediction was different. Look at why."}
                        </p>
                      ) : null}
                      {p.resolution.explanation ? (
                        <p className="small">{p.resolution.explanation}</p>
                      ) : null}
                    </div>
                  ) : p.answer !== "skipped" ? (
                    <div>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy}
                        onClick={() => send(`/predictions/${p.id}/resolve`, { method: "POST" })}
                      >
                        Check this one
                      </button>
                    </div>
                  ) : (
                    <p className="small muted">Skipped.</p>
                  )}
                </li>
              ))}
            </ol>
          </section>
          {phase === "learning" ? (
            <div className="row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || open.length > 0}
                onClick={() => send("/complete", { method: "POST" })}
              >
                Finish lesson
              </button>
              {open.length > 0 ? (
                <span className="small muted">Check each of your predictions first.</span>
              ) : null}
            </div>
          ) : (
            <section className="card stack-sm" aria-label="Next">
              <p role="status">Lesson finished. We will suggest checking this topic in 2 days.</p>
              {lesson.predictions[0] ? (
                <WalkThroughButton
                  questionId={lesson.predictions[0].question.questionId}
                  label="Walk me through an example"
                />
              ) : null}
              <div className="row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={practise}
                >
                  Practise this topic
                </button>
                <Link className="btn" href={`/courses/${lesson.courseId}`}>
                  Back to the course
                </Link>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
