"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { QueueReportView } from "@/lib/client/types";
import { REPORT_REASON_LABELS } from "@/lib/schemas/reports";
import { Alert } from "../ui/Alert";

/** Questions taken out of practice because they were reported, waiting for a decision. */
export function ReportedQuestions({ reports }: { reports: QueueReportView[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function resolve(id: string, action: "fixed" | "dismiss") {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/reports/${id}/resolve`, { body: { action } });
      router.refresh();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="stack" aria-labelledby="queue-reports">
      <h2 id="queue-reports">Reported questions ({reports.length})</h2>
      {error ? <Alert>{error}</Alert> : null}
      {reports.map((r) => (
        <article key={r.id} className="card stack-sm">
          <p className="question-prompt">{r.prompt}</p>
          <p className="small">
            <strong>{REPORT_REASON_LABELS[r.reason]}</strong>
            {r.details ? `: ${r.details}` : ""}
          </p>
          <p className="small muted">
            {r.setTitle} · out of practice until you decide.{" "}
            {r.edited ? "Edited since the report." : "Not edited yet."}
          </p>
          <div className="row">
            <Link className="btn btn-small" href={`/question-sets/${r.setId}/edit`}>
              Edit in the question set
            </Link>
            <button
              type="button"
              className="btn btn-small btn-primary"
              disabled={busy || !r.edited}
              onClick={() => void resolve(r.id, "fixed")}
            >
              I fixed it
            </button>
            <button
              type="button"
              className="btn btn-small"
              disabled={busy}
              onClick={() => void resolve(r.id, "dismiss")}
            >
              Nothing wrong, put it back
            </button>
          </div>
        </article>
      ))}
    </section>
  );
}
