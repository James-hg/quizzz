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
