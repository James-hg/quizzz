"use client";

import { useEffect } from "react";
import { FeedbackLink } from "@/components/FeedbackLink";
import { reportClientError } from "@/lib/client/report-error";

export default function ErrorPage({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    // One with a digest happened on the server, which has already recorded the real message.
    if (!error?.digest) reportClientError(error);
  }, [error]);
  return (
    <div className="card empty" role="alert">
      <h1>Something went wrong</h1>
      <p>We could not load this page. Your submitted answers are saved.</p>
      <div className="row row-center">
        <button type="button" className="btn btn-primary" onClick={() => retry()}>
          Try again
        </button>
        <FeedbackLink className="btn">Tell us what happened</FeedbackLink>
      </div>
    </div>
  );
}
