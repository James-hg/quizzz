/**
 * Grades one step of a worked solution. Pure. A step is right when it matches, as code, a step
 * that may come next in any of the question's solutions that agrees with what is already there:
 * another wording, another order of independent steps, or another method are all accepted.
 */

export type Step = { code: string; alternatives: string[]; dependsOn: number[] };
export type Path = { id: string; steps: Step[] };

const STRING_OR_SPACE = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|[ \t]+/g;

/** One line without spaces that do not separate two words. Text in quotes is left alone. */
function tightLine(line: string): string {
  const indent = line.match(/^[ \t]*/)![0].replace(/\t/g, "    ");
  const rest = line
    .slice(line.match(/^[ \t]*/)![0].length)
    .replace(
      STRING_OR_SPACE,
      (match, quoted: string | undefined, offset: number, whole: string) => {
        if (quoted) return quoted;
        const before = whole[offset - 1] ?? "";
        const after = whole[offset + match.length] ?? "";
        return /\w/.test(before) && /\w/.test(after) ? " " : "";
      },
    );
  // A trailing semicolon or comment marker spacing does not change the step.
  return indent + rest.replace(/;$/, "");
}

/**
 * Code as compared: blank lines dropped, common indentation removed (inner indentation is kept,
 * it matters in Python), and spacing around punctuation ignored.
 */
export function normalizeStep(code: string): string {
  const lines = code
    .normalize("NFC")
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => tightLine(line.replace(/\s+$/, "")));
  const common = Math.min(...lines.map((l) => l.length - l.trimStart().length), Infinity);
  return lines.map((l) => l.slice(Number.isFinite(common) ? common : 0)).join("\n");
}

const accepts = (step: Step, normalized: string) =>
  [step.code, ...step.alternatives].some((c) => normalizeStep(c) === normalized);

/**
 * Which steps of `path` the completed pieces of code are, in the order they were completed, or
 * null when this path does not contain them in an order it allows.
 */
export function matchCompleted(path: Path, completed: readonly string[]): number[] | null {
  const done: number[] = [];
  for (const code of completed) {
    const normalized = normalizeStep(code);
    const next = path.steps.findIndex(
      (step, i) =>
        !done.includes(i) &&
        step.dependsOn.every((d) => done.includes(d)) &&
        accepts(step, normalized),
    );
    if (next === -1) return null;
    done.push(next);
  }
  return done;
}

export type StepVerdict = { matched: true; pathId: string; stepIndex: number } | { matched: false };

/** Grades `answer` as the next step after `completed`, preferring the path already followed. */
export function gradeStep(input: {
  paths: readonly Path[];
  pathId: string;
  completed: readonly string[];
  answer: string;
}): StepVerdict {
  const normalized = normalizeStep(input.answer);
  if (!normalized) return { matched: false };
  const ordered = [...input.paths].sort(
    (a, b) => Number(b.id === input.pathId) - Number(a.id === input.pathId),
  );
  for (const path of ordered) {
    const done = matchCompleted(path, input.completed);
    if (!done) continue;
    const stepIndex = path.steps.findIndex(
      (step, i) =>
        !done.includes(i) &&
        step.dependsOn.every((d) => done.includes(d)) &&
        accepts(step, normalized),
    );
    if (stepIndex !== -1) return { matched: true, pathId: path.id, stepIndex };
  }
  return { matched: false };
}
