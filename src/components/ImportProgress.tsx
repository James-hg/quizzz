"use client";

import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { ImportView, JobView } from "@/lib/client/types";
import { Alert } from "./ui/Alert";

type Props = {
  importId: string;
  initialJob: JobView;
  /** Called with the import once its job has stopped (done, failed or cancelled). */
  onFinished: (next: ImportView) => void;
};

const POLL_MS = 1500;
const isRunning = (job: JobView) => job.status === "queued" || job.status === "running";

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Shows a large import while a content job reads it. While this screen is open it asks the server
 * to run the next step (`POST /api/jobs/:id/advance`), so the import finishes even where no worker
 * runs. Where a worker runs, those calls only report its progress.
 */
export function ImportProgress({ importId, initialJob, onFinished }: Props) {
  const [job, setJob] = useState(initialJob);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    let active = true;
    async function finish() {
      const { import: next } = await apiFetch<{ import: ImportView }>(`/api/imports/${importId}`);
      if (active) onFinished(next);
    }
    async function run() {
      while (active) {
        try {
          const res = await apiFetch<{ job: JobView; advanced: boolean }>(
            `/api/jobs/${initialJob.id}/advance`,
            { method: "POST" },
          );
          if (!active) return;
          setJob(res.job);
          setError(null);
          if (!isRunning(res.job)) return await finish();
          if (!res.advanced) {
            const retryIn = res.job.retryAt ? new Date(res.job.retryAt).getTime() - Date.now() : 0;
            await wait(Math.max(POLL_MS, Math.min(retryIn, 60_000)));
          }
        } catch (e) {
          if (!active) return;
          setError(errorMessage(e));
          await wait(POLL_MS * 2);
        }
      }
    }
    void run();
    return () => {
      active = false;
    };
  }, [importId, initialJob.id, onFinished]);

  async function cancel() {
    setCancelling(true);
    try {
      await apiFetch(`/api/jobs/${initialJob.id}/cancel`, { method: "POST" });
    } catch (e) {
      setError(errorMessage(e));
    }
    try {
      const { import: next } = await apiFetch<{ import: ImportView }>(`/api/imports/${importId}`);
      onFinished(next);
    } catch (e) {
      setError(errorMessage(e));
      setCancelling(false);
    }
  }

  return (
    <div className="stack page-narrow">
      <h1>Reading your file</h1>
      <p className="muted">
        Large files are read in steps. Keep this page open, or come back later: the progress is
        saved.
      </p>
      <div className="stack-sm" role="status" aria-live="polite">
        <progress
          className="job-progress"
          max={100}
          value={job.progress}
          aria-label="Import progress"
        >
          {job.progress}%
        </progress>
        <p className="small">
          {job.stepLabel} · {job.progress}%
        </p>
        {job.error ? <p className="small">{job.error}</p> : null}
      </div>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <p>
        <button type="button" className="btn btn-quiet" onClick={cancel} disabled={cancelling}>
          {cancelling ? "Cancelling…" : "Cancel import"}
        </button>
      </p>
    </div>
  );
}
