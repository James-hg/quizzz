"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { JobView } from "@/lib/client/types";
import { AI_DECLINED_MESSAGE, useAiConsent } from "./AiConsent";
import { Alert } from "./ui/Alert";

type Props = { sourceDocumentId: string; courseId: string };

const POLL_MS = 1500;
const isRunning = (job: JobView) => job.status === "queued" || job.status === "running";
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Offers to draft practice questions from the imported text. The model only proposes: every
 * question cites a passage, is saved excluded and unreviewed, and waits in the review queue.
 * While this is open it asks the server to run each step, like the import screen does.
 */
export function GenerateFromMaterial({ sourceDocumentId, courseId }: Props) {
  const { ensureConsent, explain, dialog } = useAiConsent();
  const [count, setCount] = useState(5);
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const jobId = job?.id;
  const running = job ? isRunning(job) : false;

  useEffect(() => {
    if (!jobId || !running) return;
    let active = true;
    (async () => {
      while (active) {
        try {
          const res = await apiFetch<{ job: JobView; advanced: boolean }>(
            `/api/jobs/${jobId}/advance`,
            { method: "POST" },
          );
          if (!active) return;
          setJob(res.job);
          setError(null);
          if (!isRunning(res.job)) return;
          if (!res.advanced) await wait(POLL_MS);
        } catch (e) {
          if (!active) return;
          setError(explain(e));
          await wait(POLL_MS * 2);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [jobId, running, explain]);

  async function start() {
    setError(null);
    setStarting(true);
    try {
      if (!(await ensureConsent())) {
        setError(AI_DECLINED_MESSAGE);
        return;
      }
      const res = await apiFetch<{ job: JobView }>("/api/ai/generate-from-material", {
        method: "POST",
        body: { sourceDocumentId, count },
      });
      setJob(res.job);
    } catch (e) {
      setError(explain(e));
    } finally {
      setStarting(false);
    }
  }

  async function cancel() {
    if (!job) return;
    setCancelling(true);
    try {
      const res = await apiFetch<{ job: JobView }>(`/api/jobs/${job.id}/cancel`, {
        method: "POST",
      });
      setJob(res.job);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setCancelling(false);
    }
  }

  return (
    <section className="card stack-sm" aria-labelledby="generate-heading">
      <h2 id="generate-heading">Practice questions from this material</h2>
      {dialog}
      {!job || job.status === "failed" || job.status === "cancelled" ? (
        <>
          <p className="muted small">
            The AI drafts questions from your text and quotes the words each one rests on. They are
            labelled AI-proposed, stay out of practice, and wait in the review queue until you
            approve them.
          </p>
          {job?.status === "failed" ? <Alert tone="error">{job.error}</Alert> : null}
          {job?.status === "cancelled" ? <p className="small">Cancelled.</p> : null}
          <div className="row">
            <label htmlFor="generate-count" className="small">
              How many
            </label>
            <select
              id="generate-count"
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            >
              {[3, 5, 10].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-small" disabled={starting} onClick={start}>
              {starting ? "Starting…" : "Draft questions"}
            </button>
          </div>
        </>
      ) : null}
      {job && running ? (
        <div className="stack-sm" role="status" aria-live="polite">
          <progress className="job-progress" max={100} value={job.progress} aria-label="Progress">
            {job.progress}%
          </progress>
          <p className="small">{job.stepLabel}</p>
          <button
            type="button"
            className="btn btn-quiet btn-small"
            disabled={cancelling}
            onClick={cancel}
          >
            {cancelling ? "Cancelling…" : "Cancel"}
          </button>
        </div>
      ) : null}
      {job?.status === "succeeded" ? (
        <Alert tone="success">
          {job.stepLabel}. <Link href={`/courses/${courseId}/review`}>Open the review queue</Link>
        </Alert>
      ) : null}
      {error ? <Alert tone="error">{error}</Alert> : null}
    </section>
  );
}
