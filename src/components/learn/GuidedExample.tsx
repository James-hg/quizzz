"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { GuidedView } from "@/server/guided/service";
import { CodeBlock } from "../code/CodeBlock";
import { CodeEditor } from "../code/CodeEditor";
import { Alert } from "../ui/Alert";

type Feedback = { matched: boolean } | null;

const SOURCE = {
  shown: "Worked for you",
  answered: "Your step",
  revealed: "Shown when you asked",
} as const;

/** One step at a time: what is done is visible, what is blank is for the student to write. */
export function GuidedExample({
  initial,
  language,
}: {
  initial: GuidedView;
  language: string | null;
}) {
  const router = useRouter();
  const [activity, setActivity] = useState(initial);
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState<Feedback>(null);
  const [error, setError] = useState<string | null>(null);
  const [noFollowUp, setNoFollowUp] = useState(false);
  const [busy, setBusy] = useState(false);
  // One key per answer: a retry after a lost response is not a second try.
  const key = useRef<string | null>(null);

  const done = activity.status === "completed";
  const current = activity.steps.findIndex((s) => s.state === "blank");

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await task();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const check = () =>
    run(async () => {
      key.current ??= crypto.randomUUID();
      const res = await apiFetch<{ matched: boolean; activity: GuidedView }>(
        `/api/guided/${activity.id}/steps`,
        { body: { answer, idempotencyKey: key.current } },
      );
      key.current = null;
      setActivity(res.activity);
      setFeedback({ matched: res.matched });
      if (res.matched) setAnswer("");
    });

  const support = (action: "reveal" | "fade" | "finish") =>
    run(async () => {
      const res = await apiFetch<{ activity: GuidedView }>(`/api/guided/${activity.id}/support`, {
        body: { action },
      });
      setActivity(res.activity);
      setFeedback(null);
    });

  const followUp = () =>
    run(async () => {
      const res = await apiFetch<{ sessionId: string | null }>(
        `/api/guided/${activity.id}/follow-up`,
        { body: {} },
      );
      if (res.sessionId) router.push(`/sessions/${res.sessionId}`);
      else setNoFollowUp(true);
    });

  return (
    <div className="stack">
      {error ? <Alert>{error}</Alert> : null}
      <div className="card stack-sm">
        <p className="question-prompt">{activity.prompt}</p>
        {activity.codeSnippet ? (
          <CodeBlock code={activity.codeSnippet} language={language} />
        ) : null}
        <p className="small muted">
          Method: {activity.methodLabel}.{" "}
          {activity.kind === "worked_example"
            ? "Read it through: the next one leaves a step for you."
            : "Fill in the blank steps. This is practice and is not scored."}
        </p>
      </div>

      <ol className="stack">
        {activity.steps.map((step, i) => (
          <li key={i} className="stack-sm">
            <strong>{step.instruction}</strong>
            {step.state !== "blank" ? (
              <>
                <div className="small muted">{SOURCE[step.state]}</div>
                <CodeBlock code={step.code ?? ""} language={language} />
                {step.explanation ? <p className="small">{step.explanation}</p> : null}
              </>
            ) : i === current ? (
              <form
                className="stack-sm"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (answer.trim()) void check();
                }}
              >
                <div className="field">
                  <label htmlFor="step-code">Your code for this step</label>
                  <CodeEditor
                    id="step-code"
                    language={language}
                    rows={3}
                    value={answer}
                    onChange={(value) => {
                      setAnswer(value);
                      key.current = null;
                    }}
                  />
                </div>
                <div className="row">
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={busy || !answer.trim()}
                  >
                    Check step
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => support("reveal")}
                  >
                    Show this step
                  </button>
                </div>
              </form>
            ) : (
              <span className="small muted">Blank</span>
            )}
          </li>
        ))}
      </ol>

      <p role="status">
        {feedback
          ? feedback.matched
            ? "That step works."
            : "Not quite. Check the step's goal and try again, or have it shown."
          : ""}
      </p>

      <div className="row">
        {!done && activity.remaining === 0 ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => support("finish")}
          >
            I have read it
          </button>
        ) : null}
        {activity.canFade ? (
          <button type="button" className="btn" disabled={busy} onClick={() => support("fade")}>
            Leave one more step to me
          </button>
        ) : null}
        {done ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={followUp}>
            Try a new problem on your own
          </button>
        ) : null}
        <Link className="btn" href={`/courses/${activity.courseId}`}>
          Back to the course
        </Link>
      </div>
      {noFollowUp ? (
        <p role="status">
          This course has no other question like this to try on your own yet. Add one, or come back
          to this topic later.
        </p>
      ) : null}
    </div>
  );
}
