"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  backspace,
  closeBrace,
  indent,
  newline,
  outdent,
  toggleComment,
  type Edit,
} from "@/lib/code-edit";

type Highlight = (code: string, language: string | null | undefined) => string | null;
let loaded: Highlight | null = null;
/** Longer code is shown plain, so typing stays quick. */
const MAX_HIGHLIGHT = 50_000;

type Props = {
  /** For the `<label htmlFor>`. */
  id: string;
  value: string;
  onChange: (value: string) => void;
  language?: string | null;
  /** The height to start at, in lines. It grows with the code, then scrolls. */
  rows?: number;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  /** Ctrl+Enter or Cmd+Enter. */
  onRun?: () => void;
};

/**
 * A text box for writing code: line numbers, colours, and Tab, Enter and Backspace that understand
 * indentation. It is a real `<textarea>` over a coloured copy of the text, so phone keyboards,
 * screen readers, undo and spell-check settings behave as in any text box, and it stays usable if
 * the highlighter never loads.
 *
 * Tab indents, so Esc and then Tab leaves the box; the hint under it says so.
 */
export function CodeEditor({
  id,
  value,
  onChange,
  language = null,
  rows = 4,
  disabled = false,
  required = false,
  invalid = false,
  onRun,
}: Props) {
  const hintId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const select = useRef<{ start: number; end: number } | null>(null);
  /** Esc was pressed: the next Tab moves on instead of indenting. */
  const leaving = useRef(false);
  const [highlight, setHighlight] = useState<Highlight | null>(() => loaded);

  useEffect(() => {
    if (highlight) return;
    let cancelled = false;
    import("@/lib/highlight")
      .then((module) => {
        loaded = module.highlightCode;
        if (!cancelled) setHighlight(() => module.highlightCode);
      })
      .catch(() => {}); // Plain text is fine.
    return () => {
      cancelled = true;
    };
  }, [highlight]);

  // A text box turns every line ending into \n, so the copy behind it must too.
  const shown = value.replace(/\r\n?/g, "\n");
  const html = useMemo(
    () => (highlight && shown.length <= MAX_HIGHLIGHT ? highlight(shown, language) : null),
    [highlight, shown, language],
  );
  const lineCount = shown.split("\n").length;

  // Only needed when an edit could not go through the browser (see `apply`).
  useLayoutEffect(() => {
    if (!select.current) return;
    box.current?.setSelectionRange(select.current.start, select.current.end);
    select.current = null;
  }, [value]);

  function apply(edit: Edit | null): boolean {
    const target = box.current;
    if (!edit || !target) return false;
    target.setSelectionRange(edit.from, edit.to);
    // The old command is the only way to change a text box and keep the browser's own undo.
    const done =
      typeof document.execCommand === "function" &&
      (edit.insert
        ? document.execCommand("insertText", false, edit.insert)
        : document.execCommand("delete"));
    if (done) {
      target.setSelectionRange(edit.start, edit.end);
    } else {
      select.current = { start: edit.start, end: edit.end };
      onChange(target.value.slice(0, edit.from) + edit.insert + target.value.slice(edit.to));
    }
    return true;
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    const text = event.currentTarget.value;
    const selection = {
      start: event.currentTarget.selectionStart,
      end: event.currentTarget.selectionEnd,
    };
    const leave = leaving.current;
    if (key !== "Shift") leaving.current = key === "Escape";

    if (event.ctrlKey || event.metaKey) {
      if (key === "Enter" && onRun) {
        event.preventDefault();
        onRun();
      } else if (key === "/") {
        event.preventDefault();
        apply(toggleComment(text, selection, language));
      }
      return;
    }
    if (event.altKey) return;
    if (key === "Tab") {
      if (leave) return;
      event.preventDefault();
      apply(event.shiftKey ? outdent(text, selection) : indent(text, selection));
    } else if (key === "Enter") {
      if (apply(newline(text, selection, language))) event.preventDefault();
    } else if (key === "Backspace") {
      if (apply(backspace(text, selection))) event.preventDefault();
    } else if (key === "}") {
      if (apply(closeBrace(text, selection, key))) event.preventDefault();
    }
  }

  return (
    <>
      <div
        className={`code-editor ${html !== null ? "code-editor-live" : ""}`}
        data-invalid={invalid || undefined}
        data-disabled={disabled || undefined}
      >
        <div className="code-editor-inner">
          <div className="code-editor-numbers" aria-hidden="true">
            {Array.from({ length: lineCount }, (_, i) => i + 1).join("\n")}
          </div>
          <div className="code-editor-body" style={{ minHeight: `calc(${rows} * 1.5em + 1rem)` }}>
            <pre className="code-editor-layer" aria-hidden="true">
              {html !== null ? (
                // Safe: highlight.js escapes the code and only adds its own span elements.
                <code dangerouslySetInnerHTML={{ __html: `${html}\n` }} />
              ) : (
                <code>{`${shown}\n`}</code>
              )}
            </pre>
            <textarea
              ref={box}
              id={id}
              value={value}
              wrap="off"
              rows={1}
              spellCheck={false}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              disabled={disabled}
              required={required}
              aria-invalid={invalid || undefined}
              aria-describedby={hintId}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={onKeyDown}
              onBlur={() => (leaving.current = false)}
            />
          </div>
        </div>
      </div>
      <p className="small muted" id={hintId}>
        Tab indents. To leave the box, press Esc, then Tab.
        {onRun ? " Ctrl+Enter (or ⌘+Enter) runs it." : ""}
      </p>
    </>
  );
}
