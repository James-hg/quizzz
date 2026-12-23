/** Languages the in-browser runner can run. Java and C++ are not offered (docs/code-runner.md). */
export const RUNNABLE_LANGUAGES = ["python", "javascript", "c"] as const;
export type RunnableLanguage = (typeof RUNNABLE_LANGUAGES)[number];

export function isRunnable(language: string | null | undefined): language is RunnableLanguage {
  return (RUNNABLE_LANGUAGES as readonly string[]).includes(language ?? "");
}

/** What to say while a language's runtime is loading for the first time. */
export const loadingMessage = (language: string) =>
  language === "c"
    ? "Loading the C compiler (first time only, about 30 MB)…"
    : "Loading Python (first time only, a few seconds)…";

/** How output or a return value is compared with what a test expects. */
export type CompareMode = "exact" | "trimmed" | "float";

/** One thing to run: the whole program with some input, or one function call. */
export type RunTest =
  | { id: string; kind: "io"; stdin?: string }
  | { id: string; kind: "call"; functionName: string; args: unknown[] };

export type RunLimits = {
  /** Per test. The worker is stopped when it runs longer. */
  timeMs: number;
  /** Characters of stdout + stderr per test. */
  maxOutput: number;
};

export const DEFAULT_LIMITS: RunLimits = { timeMs: 5_000, maxOutput: 20_000 };

export type RunStatus = "ok" | "error" | "timeout" | "stopped" | "unavailable";

export type TestRun = {
  testId: string;
  status: RunStatus;
  stdout: string;
  stderr: string;
  /** JSON of a call's return value (or its repr when it is not JSON-like). */
  returnValue?: string;
  truncated: boolean;
  durationMs: number;
};

/** Messages a runner worker sends back. */
export type WorkerReply =
  | { type: "ready" }
  | { type: "compiled"; ok: boolean; output: string; program?: Uint8Array }
  | { type: "failed"; error: string }
  | {
      type: "done";
      status: "ok" | "error" | "timeout";
      stdout: string;
      stderr: string;
      /** Why the program stopped, when the worker keeps that apart from what it wrote itself. */
      error?: string;
      returnValue?: string;
      truncated: boolean;
    };

/** The part of a Worker the runner uses, so tests can pass a fake. */
export type WorkerLike = {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent | Event) => void) | null;
};
