"use client";

import { useId } from "react";
import { CodeEditor } from "../code/CodeEditor";

type Props = {
  /** The buggy program as shown. */
  code: string;
  language?: string | null;
  askForLine: boolean;
  value: { selectedLines: number[]; code: string };
  disabled: boolean;
  onPickLine: (line: number) => void;
  onCode: (code: string) => void;
  onReset: () => void;
};

/**
 * Find and fix the bug: pick the wrong line(s) (toggle buttons, so it works with a keyboard and
 * a screen reader), then edit a copy of the program.
 */
export function BugFixInput({
  code,
  language = null,
  askForLine,
  value,
  disabled,
  onPickLine,
  onCode,
  onReset,
}: Props) {
  const fixId = useId();
  const lines = code
    .replace(/\r\n|\r/g, "\n")
    .replace(/\n+$/, "")
    .split("\n");
  const changed = value.code !== code;
  return (
    <div className="bugfix stack-sm">
      {askForLine ? (
        <div role="group" aria-labelledby={`${fixId}-lines`}>
          <p id={`${fixId}-lines`}>
            <strong>Which line is wrong?</strong>{" "}
            <span className="muted small">(pick one or more)</span>
          </p>
          <ol className="bugfix-lines">
            {lines.map((text, i) => {
              const n = i + 1;
              const picked = value.selectedLines.includes(n);
              return (
                <li key={n}>
                  <button
                    type="button"
                    className={`bugfix-line ${picked ? "bugfix-line-picked" : ""}`}
                    aria-pressed={picked}
                    aria-label={`Line ${n}: ${text.trim() || "(blank)"}`}
                    disabled={disabled}
                    onClick={() => onPickLine(n)}
                  >
                    <span className="bugfix-num" aria-hidden="true">
                      {n}
                    </span>
                    <code>{text || " "}</code>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      ) : null}
      <div className="field">
        <label htmlFor={fixId}>Your fixed code</label>
        <CodeEditor
          id={fixId}
          language={language}
          rows={Math.max(lines.length + 1, 4)}
          value={value.code}
          disabled={disabled}
          onChange={onCode}
        />
      </div>
      {changed && !disabled ? (
        <button type="button" className="btn" onClick={onReset}>
          Start again from the original code
        </button>
      ) : null}
    </div>
  );
}
