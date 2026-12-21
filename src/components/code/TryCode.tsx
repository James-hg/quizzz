"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  browserRunner,
  loadingMessage,
  type RunnableLanguage,
  type RunnerStatus,
  type TestRun,
} from "@/lib/runner";

const LABEL: Record<RunnableLanguage, string> = {
  python: "Python",
  javascript: "JavaScript",
  c: "C",
};
const STARTER: Record<RunnableLanguage, string> = {
  python: 'name = input("Your name? ")\nprint(f"Hello, {name}!")',
  javascript: "const name = input();\nconsole.log(`Hello, ${name}!`);",
  c: '#include <stdio.h>\n\nint main(void) {\n    char name[64];\n    scanf("%63s", name);\n    printf("Hello, %s!\\n", name);\n    return 0;\n}',
};

/**
 * Run a program in the browser with some input and see what it prints. Nothing is sent to the
 * server and nothing is graded: it is a scratchpad.
 */
export function TryCode({ initialLanguage = "python" }: { initialLanguage?: RunnableLanguage }) {
  const id = useId();
  const [language, setLanguage] = useState<RunnableLanguage>(initialLanguage);
  const [code, setCode] = useState(STARTER[initialLanguage]);
  const [stdin, setStdin] = useState("Ada");
  const [status, setStatus] = useState<RunnerStatus | "idle">("idle");
  const [result, setResult] = useState<TestRun | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  function changeLanguage(next: RunnableLanguage) {
    // Keep the student's code unless it is still the other language's example.
    if (code === STARTER[language]) setCode(STARTER[next]);
    setLanguage(next);
    setResult(null);
  }

  async function run() {
    const controller = new AbortController();
    abort.current = controller;
    setResult(null);
    const [outcome] = await browserRunner().run({
      language,
      code,
      tests: [{ id: "run", kind: "io", stdin }],
      signal: controller.signal,
      onStatus: setStatus,
    });
    setResult(outcome ?? null);
    setStatus("idle");
    abort.current = null;
  }

  const busy = status !== "idle";
  return (
    <div className="stack-sm">
      <div className="field">
        <label htmlFor={`${id}-lang`}>Language</label>
        <select
          id={`${id}-lang`}
          value={language}
          disabled={busy}
          onChange={(e) => changeLanguage(e.target.value as RunnableLanguage)}
        >
          {(Object.keys(LABEL) as RunnableLanguage[]).map((l) => (
            <option key={l} value={l}>
              {LABEL[l]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-code`}>Code</label>
        <textarea
          id={`${id}-code`}
          className="code-input"
          rows={10}
          value={code}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          onChange={(e) => setCode(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-stdin`}>
          {language === "c" ? "Input" : "Input (one line per input() call)"}
        </label>
        <textarea
          id={`${id}-stdin`}
          className="code-input"
          rows={3}
          value={stdin}
          spellCheck={false}
          onChange={(e) => setStdin(e.target.value)}
        />
      </div>
      <div className="row">
        <button type="button" className="btn btn-primary" onClick={run} disabled={busy}>
          Run
        </button>
        {busy ? (
          <button type="button" className="btn" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        ) : null}
        <span role="status" aria-live="polite" className="muted small">
          {status === "loading"
            ? loadingMessage(language)
            : status === "running"
              ? "Running…"
              : result
                ? `Finished: ${describe(result)}`
                : ""}
        </span>
      </div>
      {result ? <RunOutput result={result} /> : null}
    </div>
  );
}

function describe(result: TestRun): string {
  if (result.truncated) return "output limit reached";
  switch (result.status) {
    case "ok":
      return `ran in ${result.durationMs} ms`;
    case "error":
      return "the program stopped with an error";
    case "timeout":
      return "stopped by the time limit";
    case "stopped":
      return "stopped";
    case "unavailable":
      return "could not run";
  }
}

export function RunOutput({ result }: { result: TestRun }) {
  return (
    <div className="stack-sm">
      <div>
        <strong>Output</strong>
        <pre className="code run-output" tabIndex={0} aria-label="Program output">
          {result.stdout || "(nothing printed)"}
          {result.truncated ? "\n… output cut off at the limit" : ""}
        </pre>
      </div>
      {result.stderr ? (
        <div>
          {/* A C program that ran can still carry compiler warnings. */}
          <strong>{result.status === "ok" ? "Warnings" : "Errors"}</strong>
          <pre
            className="code run-output run-error"
            tabIndex={0}
            aria-label={result.status === "ok" ? "Warnings" : "Errors"}
          >
            {result.stderr}
          </pre>
        </div>
      ) : null}
    </div>
  );
}
