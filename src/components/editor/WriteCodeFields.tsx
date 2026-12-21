"use client";

import { useId } from "react";
import { emptyTest, type WriteCodeDraft, type WriteCodeTestDraft } from "./write-code-draft";

type Props = {
  value: WriteCodeDraft;
  onChange: (next: WriteCodeDraft) => void;
  error?: string;
  /** Tests the reference solution failed in the last check, to show beside the error. */
  failures?: { name: string; detail: string }[];
};

const LANGUAGES: [WriteCodeDraft["language"], string][] = [
  ["python", "Python"],
  ["javascript", "JavaScript"],
  ["c", "C"],
  ["java", "Java (can't be run yet)"],
  ["cpp", "C++ (can't be run yet)"],
];

/** Editor fields for a write-code exercise: starter code, reference solution and the tests. */
export function WriteCodeFields({ value, onChange, error, failures = [] }: Props) {
  const uid = useId();
  const set = (patch: Partial<WriteCodeDraft>) => onChange({ ...value, ...patch });
  const isC = value.language === "c";
  // C is tested only by what the program prints: there is no calling one of its functions.
  const setLanguage = (language: WriteCodeDraft["language"]) =>
    set({
      language,
      ...(language === "c" ? { tests: value.tests.map((t) => ({ ...t, kind: "io" })) } : {}),
    });
  const setTest = (index: number, patch: Partial<WriteCodeTestDraft>) =>
    set({ tests: value.tests.map((t, i) => (i === index ? { ...t, ...patch } : t)) });

  return (
    <fieldset aria-describedby={error ? `${uid}-err` : undefined}>
      <legend>Write-code exercise</legend>
      <div className="field">
        <label htmlFor={`${uid}-lang`}>Language</label>
        <select
          id={`${uid}-lang`}
          value={value.language}
          onChange={(e) => setLanguage(e.target.value as WriteCodeDraft["language"])}
        >
          {LANGUAGES.map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        <p className="hint">
          Students run their code in their browser. Java and C++ can be saved but are not offered to
          students yet.
          {isC
            ? " C is tested by what the program prints, and a run stops on mistakes such as a null pointer, dividing by zero, going past an array or overflowing a signed integer."
            : ""}
        </p>
      </div>
      <div className="field">
        <label htmlFor={`${uid}-starter`}>Starter code (optional)</label>
        <textarea
          id={`${uid}-starter`}
          className="mono"
          style={{ minHeight: "5rem" }}
          spellCheck={false}
          value={value.starterCode}
          onChange={(e) => set({ starterCode: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${uid}-solution`}>Reference solution</label>
        <textarea
          id={`${uid}-solution`}
          className="mono"
          style={{ minHeight: "6rem" }}
          spellCheck={false}
          value={value.solution}
          aria-invalid={error ? true : undefined}
          onChange={(e) => set({ solution: e.target.value })}
        />
        <p className="hint">
          Only you see this until a student has answered. When you save, it is run against every
          test, and it cannot be saved unless it passes them all.
        </p>
      </div>

      <h3>Tests (students see these)</h3>
      <ol className="stack-sm" style={{ paddingLeft: "1.25rem" }}>
        {value.tests.map((test, i) => (
          <li key={test.id}>
            <div className="field">
              <label htmlFor={`${uid}-name-${i}`}>Test {i + 1} name</label>
              <input
                id={`${uid}-name-${i}`}
                type="text"
                autoComplete="off"
                value={test.name}
                onChange={(e) => setTest(i, { name: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-kind-${i}`}>How it is tested</label>
              <select
                id={`${uid}-kind-${i}`}
                value={test.kind}
                onChange={(e) => setTest(i, { kind: e.target.value as "io" | "call" })}
              >
                <option value="io">Run the program with input, compare what it prints</option>
                {isC ? null : (
                  <option value="call">Call a function, compare what it returns</option>
                )}
              </select>
            </div>
            {test.kind === "io" ? (
              <div className="field">
                <label htmlFor={`${uid}-stdin-${i}`}>
                  {isC ? "Input" : "Input (one line per input() call)"}
                </label>
                <textarea
                  id={`${uid}-stdin-${i}`}
                  className="mono"
                  spellCheck={false}
                  value={test.stdin}
                  onChange={(e) => setTest(i, { stdin: e.target.value })}
                />
              </div>
            ) : (
              <>
                <div className="field">
                  <label htmlFor={`${uid}-fn-${i}`}>Function name</label>
                  <input
                    id={`${uid}-fn-${i}`}
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    value={test.functionName}
                    onChange={(e) => setTest(i, { functionName: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label htmlFor={`${uid}-args-${i}`}>Arguments (a JSON list)</label>
                  <input
                    id={`${uid}-args-${i}`}
                    type="text"
                    className="mono"
                    autoComplete="off"
                    spellCheck={false}
                    value={test.args}
                    onChange={(e) => setTest(i, { args: e.target.value })}
                  />
                </div>
              </>
            )}
            <div className="field">
              <label htmlFor={`${uid}-exp-${i}`}>
                {test.kind === "io" ? "Expected output" : "Expected return value (JSON)"}
              </label>
              <textarea
                id={`${uid}-exp-${i}`}
                className="mono"
                spellCheck={false}
                value={test.expected}
                onChange={(e) => setTest(i, { expected: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor={`${uid}-cmp-${i}`}>Comparison</label>
              <select
                id={`${uid}-cmp-${i}`}
                value={test.compare}
                onChange={(e) =>
                  setTest(i, { compare: e.target.value as WriteCodeTestDraft["compare"] })
                }
              >
                <option value="trimmed">Ignore spaces at the end of lines</option>
                <option value="exact">Exact</option>
                <option value="float">Numbers may differ slightly</option>
              </select>
            </div>
            {value.tests.length > 1 ? (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => set({ tests: value.tests.filter((_, j) => j !== i) })}
              >
                Remove test {i + 1}
              </button>
            ) : null}
          </li>
        ))}
      </ol>
      <button
        type="button"
        className="btn btn-small"
        onClick={() => set({ tests: [...value.tests, emptyTest(value.tests)] })}
      >
        Add a test
      </button>

      {error ? (
        <p className="field-error" id={`${uid}-err`}>
          {error}
        </p>
      ) : null}
      {failures.length > 0 ? (
        <ul aria-label="Tests the reference solution failed">
          {failures.map((f) => (
            <li key={f.name}>
              <strong>{f.name}</strong>: {f.detail}
            </li>
          ))}
        </ul>
      ) : null}
    </fieldset>
  );
}
