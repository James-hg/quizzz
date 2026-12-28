"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { WriteCodeTest } from "@/lib/exercise-types/write-code";
import { loadingMessage, runExercise, type RunnerStatus, type TestVerdict } from "@/lib/runner";
import { CodeEditor } from "../code/CodeEditor";
import type { CodeTestResult } from "@/lib/client/types";
import { shortenOutput } from "@/lib/run-output";

type Props = {
  language: string;
  starterCode: string;
  tests: WriteCodeTest[];
  runnable: boolean;
  value: { code: string; results: CodeTestResult[] | null };
  disabled: boolean;
  onCode: (code: string) => void;
  onResults: (results: CodeTestResult[]) => void;
};

const LANGUAGE_NAME: Record<string, string> = {
  python: "Python",
  javascript: "JavaScript",
  java: "Java",
  c: "C",
  cpp: "C++",
};

function describeCall(test: Extract<WriteCodeTest, { kind: "call" }>): string {
  return `${test.functionName}(${test.args.map((a) => JSON.stringify(a)).join(", ")})`;
}

/**
 * What is submitted: whether each test passed, and for the first one that did not, what the
 * program did.
 */
function testResults(verdicts: TestVerdict[]): CodeTestResult[] {
  const firstFailed = verdicts.find((v) => !v.passed);
  return verdicts.map((verdict) => {
    const { test, run, passed, got } = verdict;
    const result = { testId: test.id, passed };
    if (verdict !== firstFailed) return result;
    if (run.status === "error" || run.status === "timeout") {
      return { ...result, problem: run.status };
    }
    if (run.status !== "ok") return result;
    const kept = shortenOutput(got);
    return { ...result, got: kept.got, ...(kept.shortened ? { shortened: true } : {}) };
  });
}

/**
 * Write code, run it against the exercise's tests in the browser, then submit. The tests are
 * shown (they are public); the reference solution is not here. Results come from the student's
 * own browser, so a submit is stored as self-checked practice.
 */
export function WriteCodeInput({
  language,
  starterCode,
  tests,
  runnable,
  value,
  disabled,
  onCode,
  onResults,
}: Props) {
  const id = useId();
  const [status, setStatus] = useState<RunnerStatus | "idle">("idle");
  const [verdicts, setVerdicts] = useState<Map<string, TestVerdict>>(new Map());
  const abort = useRef<AbortController | null>(null);
  const changed = value.code !== starterCode;

  useEffect(() => () => abort.current?.abort(), []);

  async function run() {
    const controller = new AbortController();
    abort.current = controller;
    setVerdicts(new Map());
    const all = await runExercise(language, value.code, tests, {
      signal: controller.signal,
      onStatus: setStatus,
      onVerdict: (v) => setVerdicts((prev) => new Map(prev).set(v.test.id, v)),
    });
    setStatus("idle");
    abort.current = null;
    // Only a run that finished every test (not stopped half-way) counts as a result.
    if (all.length === tests.length && all.every((v) => v.run.status !== "stopped")) {
      onResults(testResults(all));
    }
  }

  const busy = status !== "idle";
  const canRun = !disabled && !busy && runnable && value.code.trim() !== "";
  const ran = value.results !== null;
  const passedCount = value.results?.filter((r) => r.passed).length ?? 0;
  return (
    <div className="stack-sm">
      {!runnable ? (
        <p className="badge badge-warn">
          Running {LANGUAGE_NAME[language] ?? language} code isn&apos;t available yet, so this
          exercise can&apos;t be checked here.
        </p>
      ) : null}
      <div className="field">
        <label htmlFor={`${id}-code`}>Your {LANGUAGE_NAME[language] ?? language} code</label>
        <CodeEditor
          id={`${id}-code`}
          language={language}
          rows={6}
          value={value.code}
          disabled={disabled}
          onChange={onCode}
          onRun={canRun ? run : undefined}
        />
      </div>

      <div className="row">
        <button type="button" className="btn btn-primary" onClick={run} disabled={!canRun}>
          Run tests
        </button>
        {busy ? (
          <button type="button" className="btn" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        ) : null}
        {changed && !disabled && !busy ? (
          <button type="button" className="btn" onClick={() => onCode(starterCode)}>
            Back to the starter code
          </button>
        ) : null}
        <span role="status" aria-live="polite" className="small muted">
          {status === "loading"
            ? loadingMessage(language)
            : status === "running"
              ? "Running…"
              : ran
                ? `${passedCount} of ${tests.length} tests passed`
                : "Run the tests, then submit."}
        </span>
      </div>

      <ul className="tests" aria-label="Tests">
        {tests.map((test) => {
          const verdict = verdicts.get(test.id);
          const stored = value.results?.find((r) => r.testId === test.id);
          const passed = verdict ? verdict.passed : stored?.passed;
          const label = passed === undefined ? "not run" : passed ? "passed" : "failed";
          return (
            <li key={test.id} className={`test test-${label.replace(" ", "-")}`}>
              <p>
                <strong>{test.name}</strong>{" "}
                <span className={`badge ${passed === false ? "badge-warn" : ""}`}>
                  {passed ? "✓ " : passed === false ? "✗ " : ""}
                  {label}
                </span>
              </p>
              <p className="small muted">
                {test.kind === "io"
                  ? `Input: ${test.stdin ? JSON.stringify(test.stdin) : "(none)"} · should print: `
                  : `Call ${describeCall(test)} · should return: `}
                <code>
                  {typeof test.expected === "string"
                    ? test.expected
                    : JSON.stringify(test.expected)}
                </code>
              </p>
              {verdict && !verdict.passed ? (
                <div className="small">
                  {verdict.run.status === "ok" ? (
                    <p>
                      You got: <code>{verdict.got || "(nothing)"}</code>
                    </p>
                  ) : null}
                  {verdict.run.stderr ? (
                    <pre className="code run-output run-error" tabIndex={0} aria-label="Error">
                      {verdict.run.stderr}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
