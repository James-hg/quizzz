"use client";

import { useId } from "react";
import { MAX_WRONG_ANSWERS, NOTE_MAX_CHARS } from "@/lib/schemas/answer-notes";
import type { WrongAnswerDraft } from "./draft";

type Props = {
  rows: WrongAnswerDraft[];
  /** How many blanks the question has; 0 when it is not a fill-in question. */
  blanks: number;
  /** Program output can run over several lines. */
  multiline: boolean;
  onChange: (rows: WrongAnswerDraft[]) => void;
  error?: string;
};

/** Common wrong answers and what to tell a student who gives one. */
export function WrongAnswerNotes({ rows, blanks, multiline, onChange, error }: Props) {
  const uid = useId();
  const change = (at: number, patch: Partial<WrongAnswerDraft>) =>
    onChange(rows.map((row, i) => (i === at ? { ...row, ...patch } : row)));

  return (
    <fieldset aria-describedby={error ? `${uid}-err` : undefined}>
      <legend>Common wrong answers (optional)</legend>
      <p className="hint">A student who gives one of these sees your note after answering.</p>
      <div className="stack-sm">
        {rows.map((row, i) => (
          // Rows have no identity of their own, and every field is controlled.
          <div key={i} className="stack-sm">
            {blanks > 0 ? (
              <select
                value={row.blank}
                aria-label={`Blank for wrong answer ${i + 1}`}
                onChange={(e) => change(i, { blank: Number(e.target.value) })}
              >
                {Array.from({ length: blanks }, (_, blank) => (
                  <option key={blank} value={blank}>
                    Blank {blank + 1}
                  </option>
                ))}
              </select>
            ) : null}
            {multiline ? (
              <textarea
                className="mono"
                spellCheck={false}
                value={row.answer}
                aria-label={`Wrong answer ${i + 1}`}
                placeholder="What the student writes"
                onChange={(e) => change(i, { answer: e.target.value })}
              />
            ) : (
              <input
                type="text"
                value={row.answer}
                aria-label={`Wrong answer ${i + 1}`}
                placeholder="What the student writes"
                onChange={(e) => change(i, { answer: e.target.value })}
              />
            )}
            <textarea
              className="small"
              maxLength={NOTE_MAX_CHARS}
              value={row.note}
              aria-label={`Note for wrong answer ${i + 1}`}
              placeholder="What you would tell them"
              onChange={(e) => change(i, { note: e.target.value })}
            />
            <div>
              <button
                type="button"
                className="btn btn-small btn-quiet"
                aria-label={`Remove wrong answer ${i + 1}`}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="btn btn-small"
        disabled={rows.length >= MAX_WRONG_ANSWERS}
        onClick={() => onChange([...rows, { blank: 0, answer: "", note: "" }])}
      >
        Add a common wrong answer
      </button>
      {error ? (
        <p className="field-error" id={`${uid}-err`}>
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
