/**
 * `npm run worker`: runs content jobs (large imports) in the background, one short step at a time.
 * Stop it with Ctrl+C; it finishes the current step first. If it is killed mid-step, the step's
 * lease runs out and the next worker run resumes the job from its last saved step.
 */
import { getDb } from "@/server/db";
import { runWorker } from "@/server/jobs/runner";
import { ensureJobHandlersRegistered } from "@/server/jobs/setup";

const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (stop.signal.aborted) process.exit(1);
    console.log("Stopping after the current step (press Ctrl+C again to quit now)...");
    stop.abort();
  });
}

ensureJobHandlersRegistered();
console.log("Content job worker started.");
await runWorker(getDb(), {
  signal: stop.signal,
  onStep(result, job) {
    console.log(`${new Date().toISOString()} job ${job.id} (${job.type}): ${result}`);
  },
});
console.log("Worker stopped.");
process.exit(0);
