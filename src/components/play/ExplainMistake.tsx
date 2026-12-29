"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ApiClientError, apiFetch, errorMessage } from "@/lib/client/api";
import type { Explanation } from "@/lib/client/types";
import { AI_DECLINED_MESSAGE, useAiConsent } from "../AiConsent";
import { Alert } from "../ui/Alert";
import { Citation } from "./HelpPanel";

type Shown =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "done"; explanation: Explanation }
  | { status: "error"; message: string };

function DidThisHelp({ explanation }: { explanation: Explanation }) {
  const [helpful, setHelpful] = useState(explanation.helpful);
  const [error, setError] = useState<string | null>(null);
  const labelId = useId();

  async function rate(value: boolean) {
    setError(null);
    try {
      await apiFetch(`/api/attempts/${explanation.attemptId}/explain`, {
        method: "PATCH",
        body: { explanationId: explanation.id, helpful: value },
      });
      setHelpful(value);
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <div className="stack-sm">
      <div
        className="row small"
        role="group"
        aria-labelledby={labelId}
        style={{ flexWrap: "wrap" }}
      >
        <span id={labelId}>Did this help?</span>
        {/* The two answers stay side by side when the question wraps above them. */}
        <span className="row">
          {[true, false].map((value) => (
            <button
              key={String(value)}
              type="button"
              className={`btn btn-small ${helpful === value ? "btn-primary" : ""}`}
              aria-pressed={helpful === value}
              onClick={() => void rate(value)}
            >
              {value ? "Yes" : "No"}
            </button>
          ))}
        </span>
        {helpful !== null ? <span role="status">Thanks.</span> : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
    </div>
  );
}

function ExplanationText({ explanation }: { explanation: Explanation }) {
  const ref = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone, so focus moves to what it brought.
  useEffect(() => ref.current?.focus(), []);
  const parts = [
    ["What you may have been thinking", explanation.likelyThinking],
    ["Why that does not work here", explanation.whyItFails],
    ["Next time, check", explanation.checkNextTime],
  ];
  return (
    <div ref={ref} tabIndex={-1} className="card stack-sm" role="group" aria-label="Explanation">
      <p className="small">
        <span className="badge badge-warn">AI-generated, may be wrong</span>
      </p>
      {parts.map(([heading, text]) => (
        <div key={heading}>
          <p className="small">
            <strong>{heading}</strong>
          </p>
          <p className="small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {text}
          </p>
        </div>
      ))}
      {explanation.uncertainty ? (
        <p className="small muted">Not sure about: {explanation.uncertainty}</p>
      ) : null}
      {explanation.citations.length > 0 ? (
        <div>
          <p className="small">
            <strong>From your notes</strong>
          </p>
          <ul className="list">
            {explanation.citations.map((c) => (
              <Citation key={c.segmentId} citation={c} />
            ))}
          </ul>
        </div>
      ) : null}
      <DidThisHelp explanation={explanation} />
    </div>
  );
}

/**
 * "Why was I wrong?" beside one stored answer. The server decides what may be said and stores it,
 * so pressing it again later shows the same text. When AI cannot be used a short message says so
 * and the rest of the feedback stays as it is.
 */
export function ExplainMistake({ attemptId }: { attemptId: string }) {
  const [shown, setShown] = useState<Shown>({ status: "idle" });
  const asking = useRef(false);
  const { ensureConsent, explain, dialog } = useAiConsent();

  async function ask() {
    // Two quick presses must not ask twice.
    if (asking.current) return;
    asking.current = true;
    setShown({ status: "loading" });
    const send = () =>
      apiFetch<{ explanation: Explanation }>(`/api/attempts/${attemptId}/explain`, {
        method: "POST",
      });
    try {
      let data;
      try {
        data = await send();
      } catch (error) {
        if (!(error instanceof ApiClientError && error.code === "consent_required")) throw error;
        explain(error);
        if (!(await ensureConsent())) {
          setShown({ status: "error", message: AI_DECLINED_MESSAGE });
          return;
        }
        data = await send();
      }
      setShown({ status: "done", explanation: data.explanation });
    } catch (error) {
      setShown({ status: "error", message: errorMessage(error) });
    } finally {
      asking.current = false;
    }
  }

  return (
    <div className="stack-sm">
      {shown.status === "done" ? (
        <ExplanationText explanation={shown.explanation} />
      ) : (
        <div>
          <button
            type="button"
            className="btn btn-small"
            disabled={shown.status === "loading"}
            onClick={() => void ask()}
          >
            {shown.status === "loading" ? "Writing an explanation…" : "Why was I wrong?"}
          </button>
        </div>
      )}
      {shown.status === "error" ? <Alert tone="error">{shown.message}</Alert> : null}
      {dialog}
    </div>
  );
}
