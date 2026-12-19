import { tidyTraceback } from "./compare";
import {
  DEFAULT_LIMITS,
  isRunnable,
  type RunLimits,
  type RunTest,
  type TestRun,
  type WorkerLike,
  type WorkerReply,
} from "./types";

/** Must match the installed `pyodide` package (a unit test checks it). */
export const PYODIDE_VERSION = "314.0.8";
const PYODIDE_INDEX = `/runner/pyodide/${PYODIDE_VERSION}/`;
/** Loading Python takes a few seconds on a first visit; give up after this. */
const LOAD_TIMEOUT_MS = 60_000;

export type RunnerStatus = "loading" | "running";

export type RunOptions = {
  language: string;
  code: string;
  tests: RunTest[];
  limits?: Partial<RunLimits>;
  /** Abort to stop the run (the Stop button). */
  signal?: AbortSignal;
  onStatus?: (status: RunnerStatus) => void;
  /** Called as each test finishes, so results can show one by one. */
  onResult?: (result: TestRun) => void;
};

export type RunnerDeps = {
  makeWorker: (language: "python" | "javascript") => WorkerLike;
  now?: () => number;
};

type Outcome =
  WorkerReply | { type: "timeout" } | { type: "stopped" } | { type: "crashed"; error: string };

/** Sends one message and waits for the reply, the time limit, a crash, or Stop. */
function exchange(
  worker: WorkerLike,
  message: unknown,
  timeMs: number,
  signal?: AbortSignal,
): Promise<Outcome> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ type: "stopped" });
      return;
    }
    const finish = (outcome: Outcome) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      resolve(outcome);
    };
    const onAbort = () => finish({ type: "stopped" });
    const timer = setTimeout(() => finish({ type: "timeout" }), timeMs);
    signal?.addEventListener("abort", onAbort);
    worker.onmessage = (event) => finish(event.data);
    worker.onerror = (event) =>
      finish({
        type: "crashed",
        error: "message" in event && event.message ? String(event.message) : "The runner failed.",
      });
    if (message !== null) worker.postMessage(message);
  });
}

function blank(testId: string, status: TestRun["status"], stderr = ""): TestRun {
  return { testId, status, stdout: "", stderr, truncated: false, durationMs: 0 };
}

const TIMEOUT_MESSAGE = (ms: number) =>
  `Stopped after ${ms / 1000} s. Is there a loop that never ends, or is it waiting for input?\n`;

/**
 * Runs code in a Web Worker in the browser, never on the server. Python keeps one worker (loading
 * the interpreter is slow) and gives each test fresh globals. JavaScript gets a fresh worker per
 * test. A test that runs past the time limit has its worker stopped.
 */
export function createRunner({ makeWorker, now = () => Date.now() }: RunnerDeps) {
  let python: WorkerLike | null = null;
  let pythonReady: Promise<WorkerLike | string> | null = null;

  function dropPython() {
    python?.terminate();
    python = null;
    pythonReady = null;
  }

  /** The loaded Python worker, or an error message. */
  function loadPython(signal?: AbortSignal): Promise<WorkerLike | string> {
    if (pythonReady) return pythonReady;
    const worker = makeWorker("python");
    python = worker;
    pythonReady = exchange(
      worker,
      { type: "init", indexURL: PYODIDE_INDEX },
      LOAD_TIMEOUT_MS,
      signal,
    ).then((outcome) => {
      if (outcome.type === "ready") return worker;
      dropPython();
      if (outcome.type === "stopped") return "stopped";
      if (outcome.type === "failed" || outcome.type === "crashed") {
        return `Python could not start: ${outcome.error}`;
      }
      return "Python took too long to start. Check your connection and try again.";
    });
    return pythonReady;
  }

  async function runOne(
    language: "python" | "javascript",
    code: string,
    test: RunTest,
    limits: RunLimits,
    signal?: AbortSignal,
  ): Promise<TestRun> {
    let worker: WorkerLike;
    if (language === "python") {
      const loaded = await loadPython(signal);
      if (loaded === "stopped") return blank(test.id, "stopped");
      if (typeof loaded === "string") return blank(test.id, "unavailable", `${loaded}\n`);
      worker = loaded;
    } else {
      worker = makeWorker("javascript");
      const started = await exchange(worker, null, LOAD_TIMEOUT_MS, signal);
      if (started.type !== "ready") {
        worker.terminate();
        return started.type === "stopped"
          ? blank(test.id, "stopped")
          : blank(test.id, "unavailable", "JavaScript could not start.\n");
      }
    }

    const startedAt = now();
    const outcome = await exchange(
      worker,
      { type: "run", code, test, maxOutput: limits.maxOutput },
      limits.timeMs,
      signal,
    );
    const durationMs = now() - startedAt;
    if (language === "javascript") worker.terminate();

    if (outcome.type === "done") {
      return {
        testId: test.id,
        status: outcome.status,
        stdout: outcome.stdout,
        stderr: language === "python" ? tidyTraceback(outcome.stderr) : outcome.stderr,
        ...(outcome.returnValue !== undefined ? { returnValue: outcome.returnValue } : {}),
        truncated: outcome.truncated,
        durationMs,
      };
    }
    // Anything else leaves the worker in an unknown state: stop it (Python reloads next time).
    if (language === "python") dropPython();
    if (outcome.type === "timeout") {
      return { ...blank(test.id, "timeout", TIMEOUT_MESSAGE(limits.timeMs)), durationMs };
    }
    if (outcome.type === "stopped") return { ...blank(test.id, "stopped"), durationMs };
    const error = outcome.type === "crashed" || outcome.type === "failed" ? outcome.error : "";
    return { ...blank(test.id, "error", `The runner failed: ${error}\n`), durationMs };
  }

  return {
    async run({ language, code, tests, limits, signal, onStatus, onResult }: RunOptions) {
      const all: RunLimits = { ...DEFAULT_LIMITS, ...limits };
      if (!isRunnable(language)) {
        return tests.map((t) => {
          const result = blank(
            t.id,
            "unavailable",
            "Running this language is not available yet.\n",
          );
          onResult?.(result);
          return result;
        });
      }
      if (language === "python" && !python) onStatus?.("loading");
      const results: TestRun[] = [];
      for (const test of tests) {
        if (signal?.aborted) {
          results.push(blank(test.id, "stopped"));
          continue;
        }
        if (language === "python" && pythonReady) {
          await pythonReady;
        }
        onStatus?.("running");
        const result = await runOne(language, code, test, all, signal);
        results.push(result);
        onResult?.(result);
      }
      return results;
    },
    /** Stops the Python worker, e.g. when leaving the page. */
    dispose: dropPython,
  };
}

let shared: ReturnType<typeof createRunner> | null = null;

/** The page-wide runner, using the workers served from /runner/. */
export function browserRunner() {
  shared ??= createRunner({
    makeWorker: (language) =>
      new Worker(
        /* turbopackIgnore: true */ language === "python"
          ? "/runner/python-worker.js"
          : "/runner/js-worker.js",
        { type: "module" },
      ) as unknown as WorkerLike,
  });
  return shared;
}
