"use client";

import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { SessionResults } from "@/lib/client/types";
import { Alert } from "../ui/Alert";
import { ExplainMistake } from "./ExplainMistake";
import { ReportButton } from "./ReportButton";

type Answer = SessionResults["answers"][number];

const OUTCOME = { correct: "Correct", incorrect: "Not right", uncertain: "Could not be checked" };

function DisputeForm({ answer, onDone }: { answer: Answer; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<"correct" | "incorrect">(
    answer.outcome === "correct" ? "incorrect" : "correct",
  );
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <div>
        <button type="button" className="btn btn-small" onClick={() => setOpen(true)}>
          Disagree with the grade
        </button>
      </div>
    );
  }
  async function send() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/attempts/${answer.attemptId}/override`, { body: { outcome, reason } });
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      {error ? <Alert>{error}</Alert> : null}
      {answer.outcome === "uncertain" ? (
        <label className="field">
          <span>It should count as</span>
          <select value={outcome} onChange={(e) => setOutcome(e.target.value as "correct")}>
            <option value="correct">Correct</option>
            <option value="incorrect">Not right</option>
          </select>
        </label>
      ) : (
        <p className="small">
          It will count as <strong>{OUTCOME[outcome].toLowerCase()}</strong> from now on. The
          original grade stays on record.
        </p>
      )}
      <label className="field">
        <span>Why?</span>
        <textarea
          rows={2}
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className="row">
        <button
          type="submit"
          className="btn btn-small btn-primary"
          disabled={busy || !reason.trim()}
        >
          Change the grade
        </button>
        <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/** Each answer of a finished session, where a grade can be disputed or a question reported. */
export function AnswerList({
  answers,
  explain = false,
  onChanged,
}: {
  answers: Answer[];
  explain?: boolean;
  onChanged: () => void;
}) {
  if (answers.length === 0) return null;
  return (
    <div>
      <h2 className="small">Your answers</h2>
      <ul className="list">
        {answers.map((a) => (
          <li key={a.attemptId} className="stack-sm">
            <p className="small">{a.prompt}</p>
            <p className="small muted">
              {a.pass === 2 ? "Second try · " : ""}
              {OUTCOME[a.outcome]}
              {a.override ? ` (your change: ${a.override.reason})` : ""}
              {a.reported ? " · reported" : ""}
            </p>
            {explain && a.outcome !== "correct" ? <ExplainMistake attemptId={a.attemptId} /> : null}
            {a.canOverride ? <DisputeForm answer={a} onDone={onChanged} /> : null}
            {a.reported ? null : <ReportButton questionId={a.questionId} onReported={onChanged} />}
          </li>
        ))}
      </ul>
    </div>
  );
}
