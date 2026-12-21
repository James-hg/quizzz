"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import { Alert } from "../ui/Alert";

/** "Learn a topic": pick one, predict, read, check. */
export function LearnTopic({
  courseId,
  topics,
}: {
  courseId: string;
  topics: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [conceptId, setConceptId] = useState(topics[0]?.id ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiFetch<
        { available: true; lesson: { id: string } } | { available: false; reason: string }
      >("/api/lessons", { body: { conceptId } });
      if (res.available) {
        router.push(`/lessons/${res.lesson.id}`);
        return;
      }
      setMessage(res.reason);
    } catch (e) {
      setError(errorMessage(e));
    }
    setBusy(false);
  }

  if (topics.length === 0) {
    return (
      <p className="small muted">
        Learn a topic needs topics first.{" "}
        <Link href={`/courses/${courseId}/topics`}>Add topics to this course</Link>
      </p>
    );
  }
  return (
    <div className="stack-sm">
      <div className="row">
        <label className="small">
          <span className="muted">Topic </span>
          <select
            value={conceptId}
            onChange={(e) => {
              setConceptId(e.target.value);
              setMessage(null);
            }}
          >
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-small" disabled={busy} onClick={start}>
          Learn a topic
        </button>
        <span className="small muted">
          Guess first, read the passage from your material, then check your guesses.
        </span>
      </div>
      <p role="status" className="small">
        {message}
      </p>
      {error ? <Alert>{error}</Alert> : null}
    </div>
  );
}
