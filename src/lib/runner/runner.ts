import { reportClientError } from "@/lib/client/report-error";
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
/** Must match the installed `browsercc` package (a unit test checks it). */
export const CLANG_VERSION = "0.1.1";
const CLANG_BASE = `/runner/clang/${CLANG_VERSION}/`;
/** The C compiler is a much larger first download than Python. */
const C_LOAD_TIMEOUT_MS = 180_000;
const COMPILE_TIMEOUT_MS = 30_000;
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

export type WorkerKind = "python" | "javascript" | "c-compile" | "c-run";

export type RunnerDeps = {
  makeWorker: (kind: WorkerKind) => WorkerLike;
  /** Python or the C compiler could not be loaded: a fault in the app, not in the program. */
  onLoadFailure?: (message: string) => void;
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

/** What the program wrote to stderr, then why it stopped, starting on its own line. */
function withReason(written: string, reason: string): string {
  const gap = written && !written.endsWith("\n") ? "\n" : "";
  return `${written}${gap}${reason}`;
}

const TIMEOUT_MESSAGE = (ms: number) =>
  `Stopped after ${ms / 1000} s. Is there a loop that never ends, or is it waiting for input?\n`;

/**
 * Runs code in a Web Worker in the browser, never on the server. Python keeps one worker (loading
 * the interpreter is slow) and gives each test fresh globals. JavaScript gets a fresh worker per
 * test. C is compiled once per run by a worker that is kept (the compiler is large), and each test
 * runs the result in a fresh worker. A test that runs past the time limit has its worker stopped.
 */
export function createRunner({
  makeWorker,
  now = () => Date.now(),
  onLoadFailure = () => {},
}: RunnerDeps) {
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
        onLoadFailure(`Python could not start: ${outcome.error}`);
        return `Python could not start: ${outcome.error}`;
      }
      onLoadFailure("Python took too long to load");
      return "Python took too long to start. Check your connection and try again.";
    });
    return pythonReady;
  }

  let compiler: WorkerLike | null = null;
  let compilerReady: Promise<WorkerLike | string> | null = null;

  function dropCompiler() {
    compiler?.terminate();
    compiler = null;
    compilerReady = null;
  }

  /** The loaded C compiler worker, or an error message. */
  function loadCompiler(signal?: AbortSignal): Promise<WorkerLike | string> {
    if (compilerReady) return compilerReady;
    const worker = makeWorker("c-compile");
    compiler = worker;
    compilerReady = exchange(
      worker,
      { type: "init", baseURL: CLANG_BASE },
      C_LOAD_TIMEOUT_MS,
      signal,
    ).then((outcome) => {
      if (outcome.type === "ready") return worker;
      dropCompiler();
      if (outcome.type === "stopped") return "stopped";
      if (outcome.type === "failed" || outcome.type === "crashed") {
        onLoadFailure(`The C compiler could not start: ${outcome.error}`);
        return `The C compiler could not start: ${outcome.error}`;
      }
      onLoadFailure("The C compiler took too long to load");
      return "The C compiler took too long to load. Check your connection and try again.";
    });
    return compilerReady;
  }

  /** The compiled program and the compiler's warnings, or the result every test gets instead. */
  async function compileC(
    code: string,
    limits: RunLimits,
    signal?: AbortSignal,
  ): Promise<
    | { program: Uint8Array; warnings: string }
    | { failed: { status: TestRun["status"]; stderr: string } }
  > {
    const worker = await loadCompiler(signal);
    if (worker === "stopped") return { failed: { status: "stopped", stderr: "" } };
    if (typeof worker === "string") {
      return { failed: { status: "unavailable", stderr: `${worker}\n` } };
    }
    const outcome = await exchange(worker, { type: "compile", code }, COMPILE_TIMEOUT_MS, signal);
    if (outcome.type === "compiled") {
      const output = outcome.output.slice(0, limits.maxOutput);
      return outcome.ok && outcome.program
        ? { program: outcome.program, warnings: output }
        : { failed: { status: "error", stderr: output } };
    }
    dropCompiler();
    if (outcome.type === "stopped") return { failed: { status: "stopped", stderr: "" } };
    if (outcome.type === "timeout") {
      return {
        failed: { status: "timeout", stderr: "Compiling took too long and was stopped.\n" },
      };
    }
    const error = outcome.type === "crashed" || outcome.type === "failed" ? outcome.error : "";
    return { failed: { status: "error", stderr: `The compiler failed: ${error}\n` } };
  }

  async function runCompiled(
    program: Uint8Array,
    warnings: string,
    test: RunTest,
    limits: RunLimits,
    signal?: AbortSignal,
  ): Promise<TestRun> {
    if (test.kind !== "io") {
      return blank(test.id, "error", "C is tested by what the program prints, not by one call.\n");
    }
    const worker = makeWorker("c-run");
    try {
      const started = await exchange(worker, null, LOAD_TIMEOUT_MS, signal);
      if (started.type !== "ready") {
        return started.type === "stopped"
          ? blank(test.id, "stopped")
          : blank(test.id, "unavailable", "The program could not be started.\n");
      }
      const startedAt = now();
      const outcome = await exchange(
        worker,
        { type: "run", program, test, maxOutput: limits.maxOutput },
        limits.timeMs,
        signal,
      );
      const durationMs = now() - startedAt;
      if (outcome.type === "done") {
        const { status, stdout, stderr, truncated } = outcome;
        return {
          testId: test.id,
          status,
          stdout,
          stderr: warnings + stderr,
          truncated,
          durationMs,
        };
      }
      if (outcome.type === "timeout") {
        return { ...blank(test.id, "timeout", TIMEOUT_MESSAGE(limits.timeMs)), durationMs };
      }
      if (outcome.type === "stopped") return { ...blank(test.id, "stopped"), durationMs };
      const error = outcome.type === "crashed" || outcome.type === "failed" ? outcome.error : "";
      return { ...blank(test.id, "error", `The runner failed: ${error}\n`), durationMs };
    } finally {
      worker.terminate();
    }
  }

  async function runC(
    { code, tests, signal, onStatus, onResult }: RunOptions,
    limits: RunLimits,
  ): Promise<TestRun[]> {
    if (!compiler) onStatus?.("loading");
    else onStatus?.("running");
    const compiled = await compileC(code, limits, signal);
    const results: TestRun[] = [];
    for (const test of tests) {
      let result: TestRun;
      if ("failed" in compiled) {
        result = blank(test.id, compiled.failed.status, compiled.failed.stderr);
      } else if (signal?.aborted) {
        result = blank(test.id, "stopped");
      } else {
        onStatus?.("running");
        result = await runCompiled(compiled.program, compiled.warnings, test, limits, signal);
      }
      results.push(result);
      onResult?.(result);
    }
    return results;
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
      { type: "run", code, test, maxOutput: limits.maxOutput, timeMs: limits.timeMs },
      limits.timeMs,
      signal,
    );
    const durationMs = now() - startedAt;
    if (language === "javascript") worker.terminate();

    if (outcome.type === "done") {
      let { stderr } = outcome;
      if (outcome.error !== undefined) stderr = withReason(stderr, tidyTraceback(outcome.error));
      // The worker itself stopped a program that was still waiting, and kept what it had printed.
      if (outcome.status === "timeout") {
        stderr = withReason(stderr, TIMEOUT_MESSAGE(limits.timeMs));
      }
      return {
        testId: test.id,
        status: outcome.status,
        stdout: outcome.stdout,
        stderr,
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
    async run(options: RunOptions) {
      const { language, code, tests, limits, signal, onStatus, onResult } = options;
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
      if (language === "c") return runC(options, all);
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
    /** Stops the kept workers, e.g. when leaving the page. */
    dispose() {
      dropPython();
      dropCompiler();
    },
  };
}

let shared: ReturnType<typeof createRunner> | null = null;

const WORKER_SCRIPTS: Record<WorkerKind, string> = {
  python: "/runner/python-worker.js",
  javascript: "/runner/js-worker.js",
  "c-compile": "/runner/c-compile-worker.js",
  "c-run": "/runner/c-run-worker.js",
};

/** The page-wide runner, using the workers served from /runner/. */
export function browserRunner() {
  shared ??= createRunner({
    makeWorker: (kind) =>
      new Worker(/* turbopackIgnore: true */ WORKER_SCRIPTS[kind], {
        type: "module",
      }) as unknown as WorkerLike,
    onLoadFailure: (message) => reportClientError(new Error(message)),
  });
  return shared;
}
