"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { Alert } from "../ui/Alert";

/** Opens a worked example of a similar question, or says why there is none. */
export function WalkThroughButton({
  questionId,
  label = "Walk me through a similar example",
  note,
}: {
  questionId: string;
  label?: string;
  /** What opening it means here, e.g. that it counts as help. */
  note?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function open() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<
        { available: true; activity: { id: string } } | { available: false; reason: string }
      >("/api/guided", { body: { questionId } });
      if (res.available) {
        router.push(`/guided/${res.activity.id}`);
        return;
      }
      setMessage(res.reason);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  }

  return (
    <div className="stack-sm">
      <div className="row">
        <button type="button" className="btn btn-small" disabled={busy} onClick={open}>
          {label}
        </button>
        {note ? <span className="small muted">{note}</span> : null}
      </div>
      <p role="status" className="small muted">
        {message}
      </p>
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
