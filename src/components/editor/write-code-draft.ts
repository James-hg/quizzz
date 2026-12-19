import type { OwnerQuestionView } from "@/lib/client/types";
import { writeCodeExercise } from "@/lib/exercise-types/write-code";

export type WriteCodeTestDraft = {
  id: string;
  name: string;
  kind: "io" | "call";
  /** Program input (io tests). */
  stdin: string;
  /** Function to call, and its arguments as a JSON list, e.g. `[1, [2, 3]]` (call tests). */
  functionName: string;
  args: string;
  /** What the program should print (io), or the JSON the function should return (call). */
  expected: string;
  compare: "exact" | "trimmed" | "float";
};

export type WriteCodeDraft = {
  language: "python" | "java" | "c" | "cpp" | "javascript";
  starterCode: string;
  solution: string;
  tests: WriteCodeTestDraft[];
};

export function nextTestId(tests: { id: string }[]): string {
  let n = tests.length + 1;
  while (tests.some((t) => t.id === `t${n}`)) n++;
  return `t${n}`;
}

export function emptyTest(tests: { id: string }[] = []): WriteCodeTestDraft {
  return {
    id: nextTestId(tests),
    name: "",
    kind: "io",
    stdin: "",
    functionName: "",
    args: "[]",
    expected: "",
    compare: "trimmed",
  };
}

export function emptyWriteCode(): WriteCodeDraft {
  return { language: "python", starterCode: "", solution: "", tests: [emptyTest()] };
}

/** `[1, 2]` → the array. Anything else is reported as a problem by `testProblem`. */
function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** A plain-words problem with one test row, or null when it is fine. */
export function testProblem(test: WriteCodeTestDraft, position: number): string | null {
  const label = test.name.trim() || `Test ${position}`;
  if (!test.name.trim()) return `${label}: give the test a name.`;
  if (test.kind === "io") {
    return test.expected.trim() === "" ? `${label}: say what the program should print.` : null;
  }
  if (!test.functionName.trim()) return `${label}: name the function to call.`;
  const args = parseJson(test.args);
  if (!args.ok || !Array.isArray(args.value)) {
    return `${label}: the arguments must be a JSON list, like [1, 2].`;
  }
  return parseJson(test.expected).ok
    ? null
    : `${label}: the expected value must be JSON, like 3 or "abc" or [1, 2].`;
}

export function writeCodeToInput(draft: WriteCodeDraft): Record<string, unknown> {
  return {
    language: draft.language,
    starterCode: draft.starterCode,
    solution: draft.solution,
    tests: draft.tests.map((t) => {
      const common = { id: t.id, name: t.name.trim(), compare: t.compare };
      if (t.kind === "io") {
        return {
          ...common,
          kind: "io",
          ...(t.stdin !== "" ? { stdin: t.stdin } : {}),
          expected: t.expected,
        };
      }
      const args = parseJson(t.args);
      const expected = parseJson(t.expected);
      return {
        ...common,
        kind: "call",
        functionName: t.functionName.trim(),
        args: args.ok && Array.isArray(args.value) ? args.value : [],
        expected: expected.ok ? expected.value : null,
      };
    }),
  };
}

export function writeCodeFromQuestion(q: OwnerQuestionView): WriteCodeDraft {
  const exercise = writeCodeExercise.safeParse(q.exercise);
  if (q.answerKey.kind !== "reference" || !exercise.success) return emptyWriteCode();
  return {
    language: exercise.data.language,
    starterCode: exercise.data.starterCode,
    solution: q.answerKey.solution,
    tests: exercise.data.tests.map((t) => ({
      id: t.id,
      name: t.name,
      kind: t.kind,
      stdin: t.kind === "io" ? (t.stdin ?? "") : "",
      functionName: t.kind === "call" ? t.functionName : "",
      args: t.kind === "call" ? JSON.stringify(t.args) : "[]",
      expected: t.kind === "io" ? t.expected : JSON.stringify(t.expected),
      compare: t.compare ?? "trimmed",
    })),
  };
}
