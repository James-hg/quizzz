import type { Instrumentation } from "next";

/** Runs once when the server starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Finishes removing the files of deleted accounts if the server stopped in the middle.
  try {
    const { drainFileDeletions } = await import("@/server/account/service");
    const { getDb } = await import("@/server/db");
    await drainFileDeletions(getDb());
  } catch (error) {
    console.error("could not remove queued files", error);
  }
}

/**
 * Errors Next.js catches itself, mostly while rendering a page. API routes answer with their own
 * error shape and record theirs in `handleRoute`.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // The student closed the page or moved on.
  if (error instanceof Error && (error.name === "AbortError" || error.message === "aborted"))
    return;
  const { recordServerError } = await import("@/server/app-errors/record");
  await recordServerError(error, `${request.method} ${context.routePath}`);
};
