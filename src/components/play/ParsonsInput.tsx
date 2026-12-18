"use client";

import { useState, type DragEvent } from "react";

type Line = { id: string; text: string };
export type Arrangement = { lineIds: string[]; indents: number[] };

type Props = {
  /** Every line, in the (shuffled) order play received them. */
  lines: Line[];
  indentMatters: boolean;
  value: Arrangement;
  onChange: (next: Arrangement) => void;
  disabled?: boolean;
};

const MAX_INDENT = 8;

/**
 * Builds a Parsons answer: lines move from "Available lines" into "Your solution", where they can
 * be reordered and indented. Everything works with the keyboard (each line has labelled buttons);
 * dragging is an extra for mouse users, never the only way. Changes are announced.
 */
export function ParsonsInput({ lines, indentMatters, value, onChange, disabled = false }: Props) {
  const [announcement, setAnnouncement] = useState("");
  const [dragging, setDragging] = useState<string | null>(null);
  const text = new Map(lines.map((l) => [l.id, l.text]));
  const placed = new Set(value.lineIds);
  const available = lines.filter((l) => !placed.has(l.id));

  const update = (next: Arrangement, message: string) => {
    onChange(next);
    setAnnouncement(message);
  };
  const label = (id: string) => `"${text.get(id) ?? ""}"`;

  function add(id: string, at = value.lineIds.length) {
    const lineIds = [...value.lineIds];
    const indents = [...value.indents];
    lineIds.splice(at, 0, id);
    // A new line starts at the indent of the line above it, which is usually where it belongs.
    indents.splice(at, 0, at > 0 ? (indents[at - 1] ?? 0) : 0);
    update({ lineIds, indents }, `Added ${label(id)} at position ${at + 1}.`);
  }

  function remove(index: number) {
    const id = value.lineIds[index]!;
    update(
      {
        lineIds: value.lineIds.filter((_, i) => i !== index),
        indents: value.indents.filter((_, i) => i !== index),
      },
      `Removed ${label(id)}.`,
    );
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= value.lineIds.length || from === to) return;
    const lineIds = [...value.lineIds];
    const indents = [...value.indents];
    const [id] = lineIds.splice(from, 1);
    const [indent] = indents.splice(from, 1);
    lineIds.splice(to, 0, id!);
    indents.splice(to, 0, indent!);
    update({ lineIds, indents }, `Moved ${label(id!)} to position ${to + 1}.`);
  }

  function indentBy(index: number, delta: number) {
    const current = value.indents[index] ?? 0;
    const next = Math.min(MAX_INDENT, Math.max(0, current + delta));
    if (next === current) return;
    const indents = value.indents.map((n, i) => (i === index ? next : n));
    update(
      { lineIds: value.lineIds, indents },
      `${label(value.lineIds[index]!)} is now at indent level ${next}.`,
    );
  }

  // Drag and drop: drop on a solution line to insert before it, or on the list to add at the end.
  const onDragStart = (id: string) => (event: DragEvent) => {
    event.dataTransfer.setData("text/plain", id);
    setDragging(id);
  };
  const dropAt = (index: number) => (event: DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const id = event.dataTransfer.getData("text/plain") || dragging;
    setDragging(null);
    if (!id || disabled) return;
    const from = value.lineIds.indexOf(id);
    if (from === -1) add(id, index);
    else move(from, from < index ? index - 1 : index);
  };

  return (
    <div className="parsons">
      <section aria-labelledby="parsons-available">
        <h3 id="parsons-available" className="small">
          Available lines
        </h3>
        {available.length === 0 ? (
          <p className="hint">All lines are placed.</p>
        ) : (
          <ul className="parsons-list">
            {available.map((line) => (
              <li
                key={line.id}
                className="parsons-line"
                draggable={!disabled}
                onDragStart={onDragStart(line.id)}
              >
                <code className="mono">{line.text}</code>
                <button
                  type="button"
                  className="btn btn-small"
                  disabled={disabled}
                  onClick={() => add(line.id)}
                  aria-label={`Add ${label(line.id)} to the end of your solution`}
                >
                  Add
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="parsons-solution">
        <h3 id="parsons-solution" className="small">
          Your solution
        </h3>
        <ol
          className="parsons-list parsons-solution"
          onDragOver={(e) => e.preventDefault()}
          onDrop={dropAt(value.lineIds.length)}
        >
          {value.lineIds.length === 0 ? <li className="hint">Add lines here, in order.</li> : null}
          {value.lineIds.map((id, index) => {
            const indent = value.indents[index] ?? 0;
            return (
              <li
                key={id}
                className="parsons-line"
                draggable={!disabled}
                onDragStart={onDragStart(id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={dropAt(index)}
              >
                <code
                  className="mono"
                  style={{ paddingLeft: `${indent * 1.5}rem` }}
                  aria-label={indentMatters ? `${text.get(id)}, indent level ${indent}` : undefined}
                >
                  {text.get(id)}
                </code>
                <span className="row parsons-controls">
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={disabled || index === 0}
                    onClick={() => move(index, index - 1)}
                    aria-label={`Move ${label(id)} up`}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={disabled || index === value.lineIds.length - 1}
                    onClick={() => move(index, index + 1)}
                    aria-label={`Move ${label(id)} down`}
                  >
                    ↓
                  </button>
                  {indentMatters ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={disabled || indent === 0}
                        onClick={() => indentBy(index, -1)}
                        aria-label={`Outdent ${label(id)}`}
                      >
                        ⇤
                      </button>
                      <button
                        type="button"
                        className="btn btn-small"
                        disabled={disabled || indent === MAX_INDENT}
                        onClick={() => indentBy(index, 1)}
                        aria-label={`Indent ${label(id)}`}
                      >
                        ⇥
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-small"
                    disabled={disabled}
                    onClick={() => remove(index)}
                    aria-label={`Remove ${label(id)} from your solution`}
                  >
                    Remove
                  </button>
                </span>
              </li>
            );
          })}
        </ol>
      </section>
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
