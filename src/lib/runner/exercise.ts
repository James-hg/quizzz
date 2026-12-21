import type { WriteCodeTest } from "@/lib/exercise-types/write-code";
import { outputMatches, returnMatches } from "./compare";
import { browserRunner, CLANG_VERSION, PYODIDE_VERSION, type RunOptions } from "./runner";
import type { RunTest, TestRun } from "./types";

/** The runner version stored with a check: the runtime the tests passed on. */
export const runnerVersion = (language: string) =>
  language === "c" ? `runner-1+browsercc-${CLANG_VERSION}` : `runner-1+pyodide-${PYODIDE_VERSION}`;

export function toRunTest(test: WriteCodeTest): RunTest {
  return test.kind === "io"
    ? { id: test.id, kind: "io", stdin: test.stdin ?? "" }
    : { id: test.id, kind: "call", functionName: test.functionName, args: test.args };
}

export type TestVerdict = {
  test: WriteCodeTest;
  run: TestRun;
  passed: boolean;
  /** What the program produced, as text, for the "expected vs got" display. */
  got: string;
  expected: string;
};

const asText = (value: unknown) => (typeof value === "string" ? value : JSON.stringify(value));

/** Did one run satisfy its test? A run that errored, timed out or was stopped never passes. */
export function judge(test: WriteCodeTest, run: TestRun): TestVerdict {
  const mode = test.compare ?? "trimmed";
  const expected = asText(test.expected);
  const got = test.kind === "io" ? run.stdout : (run.returnValue ?? "");
  const matched =
    run.status === "ok" &&
    (test.kind === "io"
      ? outputMatches(run.stdout, test.expected, mode)
      : returnMatches(run.returnValue, test.expected, mode));
  return { test, run, passed: matched, got, expected };
}

/** Runs every test of an exercise against some code, in the browser, and judges each. */
export async function runExercise(
  language: string,
  code: string,
  tests: WriteCodeTest[],
  options: Pick<RunOptions, "signal" | "onStatus" | "limits"> & {
    onVerdict?: (verdict: TestVerdict) => void;
  } = {},
): Promise<TestVerdict[]> {
  const byId = new Map(tests.map((t) => [t.id, t]));
  const verdicts: TestVerdict[] = [];
  await browserRunner().run({
    language,
    code,
    tests: tests.map(toRunTest),
    signal: options.signal,
    onStatus: options.onStatus,
    limits: options.limits,
    onResult: (run) => {
      const verdict = judge(byId.get(run.testId)!, run);
      verdicts.push(verdict);
      options.onVerdict?.(verdict);
    },
  });
  return verdicts;
}
