"use client";

import { useState, useSyncExternalStore } from "react";
import { apiFetch, errorMessage } from "@/lib/client/api";
import type { ShareStatus } from "@/lib/client/types";
import { ConfirmButton } from "./ConfirmButton";
import { Alert } from "./ui/Alert";

const noSubscription = () => () => {};

/** Shows a join code in readable groups of four: abcd-efgh-jkmn. */
export const formatCode = (code: string) => code.match(/.{1,4}/g)?.join("-") ?? code;

/**
 * Share a set with students. Students who have the code get their own copy; the owner never
 * sees who joined or how they did, and this panel says so.
 */
export function ShareSetPanel({
  setId,
  initial,
  archived,
}: {
  setId: string;
  initial: ShareStatus;
  /** An archived set takes no new students. */
  archived?: boolean;
}) {
  const [status, setStatus] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  // The site's address is only known in the browser; the server renders the path alone.
  const origin = useSyncExternalStore(
    noSubscription,
    () => window.location.origin,
    () => "",
  );

  const link = status.share ? `${origin}${status.share.path}` : "";

  async function run(action: () => Promise<void>) {
    setError(null);
    setCopied(false);
    setPending(true);
    try {
      await action();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  const publish = () =>
    run(async () => {
      setStatus(
        await apiFetch<ShareStatus>(`/api/question-sets/${setId}/share`, { method: "POST" }),
      );
    });
  const stop = () =>
    run(async () => {
      await apiFetch(`/api/question-sets/${setId}/share`, { method: "DELETE" });
      setStatus({ ...status, share: null });
    });
  const copy = () =>
    run(async () => {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    });

  return (
    <section className="card stack" aria-labelledby="share-heading">
      <h2 id="share-heading">Share with students</h2>
      {error ? <Alert tone="error">{error}</Alert> : null}
      <p className="small muted">
        Students who have the link or code add their own copy of this set. You won&apos;t see who
        joined or how they do, and later edits here don&apos;t change their copies.
      </p>
      {archived ? (
        <p className="small">
          <strong>While this set is archived, its link takes no new students.</strong>
        </p>
      ) : null}
      {status.share ? (
        <>
          <dl className="share-details">
            <dt>Code</dt>
            <dd>
              <code className="share-code">{formatCode(status.share.code)}</code>
            </dd>
            <dt>Link</dt>
            <dd>
              <code className="share-link">{link || status.share.path}</code>
            </dd>
          </dl>
          <div className="row">
            <button type="button" className="btn" onClick={copy} disabled={pending || !link}>
              Copy link
            </button>
            <ConfirmButton
              label="Stop sharing"
              confirmLabel="Yes, stop sharing"
              onConfirm={stop}
              disabled={pending}
            />
          </div>
          <p role="status" className="small">
            {copied ? "Link copied." : ""}
          </p>
          <p className="hint">
            Stopping only prevents new copies. Students keep the copies they already have.
          </p>
        </>
      ) : (
        <button
          type="button"
          className="btn"
          onClick={publish}
          disabled={pending || archived || status.sharedCount === 0}
        >
          Get a share link
        </button>
      )}
      <p className="small">
        {status.sharedCount} {status.sharedCount === 1 ? "question is" : "questions are"} shared.
        {status.leftOutCount > 0
          ? ` ${status.leftOutCount} ${status.leftOutCount === 1 ? "is" : "are"} left out because ${status.leftOutCount === 1 ? "it isn't" : "they aren't"} ready to practise (excluded, waiting for review or without an answer).`
          : ""}
      </p>
    </section>
  );
}
