"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/client/report-error";
import "./globals.css";

/** Shown when even the page frame fails, so it brings its own. */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    if (!error?.digest) reportClientError(error);
  }, [error]);
  return (
    <html lang="en">
      <body>
        <title>Something went wrong · Quizzz</title>
        <main id="main" className="page">
          <div className="card empty" role="alert">
            <h1>Something went wrong</h1>
            <p>We could not load the app. Your submitted answers are saved.</p>
            <button type="button" className="btn btn-primary" onClick={() => retry()}>
              Try again
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
