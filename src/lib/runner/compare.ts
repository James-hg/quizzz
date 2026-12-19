import type { CompareMode } from "./types";

const FLOAT_TOLERANCE = 1e-6;

function lines(text: string): string[] {
  return text.replace(/\r\n?/g, "\n").split("\n");
}

/** Trailing spaces on each line and blank lines at the end do not count. */
function trimmed(text: string): string {
  return lines(text)
    .map((l) => l.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

function closeEnough(a: number, b: number): boolean {
  return Math.abs(a - b) <= FLOAT_TOLERANCE * Math.max(1, Math.abs(a), Math.abs(b));
}

const NUMBER = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?$/i;

/** Program output against expected output. */
export function outputMatches(actual: string, expected: string, mode: CompareMode): boolean {
  if (mode === "exact") return lines(actual).join("\n") === lines(expected).join("\n");
  const a = trimmed(actual);
  const e = trimmed(expected);
  if (mode === "trimmed") return a === e;
  // float: same words, and numbers equal within a small tolerance.
  const aw = a.split(/\s+/).filter(Boolean);
  const ew = e.split(/\s+/).filter(Boolean);
  return (
    aw.length === ew.length &&
    aw.every((word, i) => {
      const other = ew[i]!;
      return NUMBER.test(word) && NUMBER.test(other)
        ? closeEnough(Number(word), Number(other))
        : word === other;
    })
  );
}

function valuesMatch(actual: unknown, expected: unknown, float: boolean): boolean {
  if (typeof actual === "number" && typeof expected === "number") {
    return float ? closeEnough(actual, expected) : actual === expected;
  }
  if (Array.isArray(actual) && Array.isArray(expected)) {
    return (
      actual.length === expected.length &&
      actual.every((value, i) => valuesMatch(value, expected[i], float))
    );
  }
  if (
    actual !== null &&
    expected !== null &&
    typeof actual === "object" &&
    typeof expected === "object" &&
    !Array.isArray(actual) &&
    !Array.isArray(expected)
  ) {
    const ak = Object.keys(actual).sort();
    const ek = Object.keys(expected).sort();
    return (
      ak.length === ek.length &&
      ak.every(
        (key, i) =>
          key === ek[i] &&
          valuesMatch(
            (actual as Record<string, unknown>)[key],
            (expected as Record<string, unknown>)[key],
            float,
          ),
      )
    );
  }
  return actual === expected;
}

/**
 * A function's return value (as the JSON the worker sent) against the expected value. Python
 * tuples arrive as JSON arrays, so a tuple and a list with the same items match.
 */
export function returnMatches(
  returnJson: string | undefined,
  expected: unknown,
  mode: CompareMode,
): boolean {
  if (returnJson === undefined) return false;
  let actual: unknown;
  try {
    actual = JSON.parse(returnJson);
  } catch {
    return false;
  }
  if (mode === "trimmed" && typeof actual === "string" && typeof expected === "string") {
    return trimmed(actual) === trimmed(expected);
  }
  return valuesMatch(actual, expected, mode === "float");
}

/**
 * Python tracebacks from Pyodide start with the interpreter's own frames. Students only need the
 * part about their code, from the first frame in main.py.
 */
export function tidyTraceback(stderr: string): string {
  const all = stderr.split("\n");
  const start = all.findIndex((l) => l.includes('File "main.py"') || l.includes('File "<exec>"'));
  if (start <= 0) return stderr;
  return ["Traceback (most recent call last):", ...all.slice(start)].join("\n");
}
