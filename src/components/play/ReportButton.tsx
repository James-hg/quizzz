"use client";

import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { REPORT_REASON_LABELS, REPORT_REASONS, type ReportReason } from "@/lib/schemas/reports";
import { Alert } from "../ui/Alert";

/** "This question is broken", with a reason. */
export function ReportButton({
  questionId,
  onReported,
}: {
  questionId: string;
  onReported?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason>("wrong_answer");
  const [details, setDetails] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/questions/${questionId}/reports`, { body: { reason, details } });
      setSent(true);
      onReported?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <p role="status" className="small">
        Reported. It is out of practice until you sort it out on the course&apos;s review page.
      </p>
    );
  }
  if (!open) {
    return (
      <div>
        <button type="button" className="btn btn-small" onClick={() => setOpen(true)}>
          Report a problem
        </button>
      </div>
    );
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
      <label className="field">
        <span>What is wrong?</span>
        <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
          {REPORT_REASONS.map((r) => (
            <option key={r} value={r}>
              {REPORT_REASON_LABELS[r]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Details (optional)</span>
        <textarea
          rows={2}
          maxLength={1000}
          value={details}
          onChange={(e) => setDetails(e.target.value)}
        />
      </label>
      <div className="row">
        <button type="submit" className="btn btn-small btn-primary" disabled={busy}>
          Send report
        </button>
        <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
