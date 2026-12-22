/**
 * Editing help for code typed into a text box: indenting, new lines and comments. Pure functions,
 * so the rules can be tested without a browser. Each returns the replacement to make, or null to
 * leave the key to the browser.
 */
export type Selection = { start: number; end: number };
/** Replace `from`..`to` with `insert`, then select `start`..`end`. */
export type Edit = { from: number; to: number; insert: string } & Selection;

const LINE_COMMENT: Record<string, string> = { python: "#" };
const lineStart = (text: string, at: number) => text.lastIndexOf("\n", at - 1) + 1;
const lineEnd = (text: string, at: number) => {
  const end = text.indexOf("\n", at);
  return end === -1 ? text.length : end;
};
const leading = (line: string) => /^[ \t]*/.exec(line)![0];

/** One indent level, following the code that is already there; four spaces otherwise. */
export function indentUnit(text: string): string {
  const first = /^([ \t]+)\S/m.exec(text)?.[1];
  if (first?.startsWith("\t")) return "\t";
  return first?.length === 2 ? "  " : "    ";
}

/** The whole lines a selection touches. A line is not touched when only its start is reached. */
function selectedLines(text: string, { start, end }: Selection) {
  const from = lineStart(text, start);
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const to = lineEnd(text, last);
  return { from, to, lines: text.slice(from, to).split("\n") };
}

/** Replaces whole lines and keeps the selection on the same text. */
function replaceLines(text: string, selection: Selection, change: (line: string) => string): Edit {
  const { from, to, lines } = selectedLines(text, selection);
  const changed = lines.map(change);
  const insert = changed.join("\n");
  const first = changed[0]!.length - lines[0]!.length;
  const total = insert.length - (to - from);
  const start = Math.max(from, selection.start + first);
  return { from, to, insert, start, end: Math.max(start, selection.end + total) };
}

export function indent(text: string, selection: Selection): Edit {
  const unit = indentUnit(text);
  const { start, end } = selection;
  if (text.slice(start, end).includes("\n")) {
    return replaceLines(text, selection, (line) => (line.trim() ? unit + line : line));
  }
  // Up to the next indent stop, so a stray space is put right.
  const column = start - lineStart(text, start);
  const insert = unit === "\t" ? unit : " ".repeat(unit.length - (column % unit.length));
  return { from: start, to: end, insert, start: start + insert.length, end: start + insert.length };
}

export function outdent(text: string, selection: Selection): Edit | null {
  const unit = indentUnit(text);
  const edit = replaceLines(text, selection, (line) => {
    if (line.startsWith("\t")) return line.slice(1);
    const spaces = /^ */.exec(line)![0].length;
    return line.slice(Math.min(spaces, unit === "\t" ? 4 : unit.length));
  });
  return edit.insert === text.slice(edit.from, edit.to) ? null : edit;
}

/** Enter: keeps the indent, and goes one level deeper after a line that opens a block. */
export function newline(text: string, { start, end }: Selection, language?: string | null): Edit {
  const before = text.slice(lineStart(text, start), start);
  const base = leading(before);
  const opens =
    language === "python" ? /[:([{]\s*(#.*)?$/.test(before) : /[{([]\s*(\/\/.*)?$/.test(before);
  const inner = "\n" + base + (opens ? indentUnit(text) : "");
  // Between a bracket and its partner, the partner goes on a line of its own.
  const partner = opens && /^[ \t]*[})\]]/.test(text.slice(end));
  const caret = start + inner.length;
  return {
    from: start,
    to: end,
    insert: partner ? `${inner}\n${base}` : inner,
    start: caret,
    end: caret,
  };
}

/** Backspace inside the indent removes a whole level. */
export function backspace(text: string, { start, end }: Selection): Edit | null {
  if (start !== end) return null;
  const before = text.slice(lineStart(text, start), start);
  const unit = indentUnit(text);
  if (unit === "\t" || before.length < 2 || !/^ +$/.test(before)) return null;
  const from = start - (before.length % unit.length || unit.length);
  return { from, to: start, insert: "", start: from, end: from };
}

/** A closing brace typed on a blank, indented line moves back one level. */
export function closeBrace(text: string, { start, end }: Selection, key: string): Edit | null {
  if (start !== end) return null;
  const from = lineStart(text, start);
  const before = text.slice(from, start);
  if (!before || before.trim()) return null;
  const unit = indentUnit(text);
  if (!before.endsWith(unit)) return null;
  const insert = before.slice(0, -unit.length) + key;
  return { from, to: start, insert, start: from + insert.length, end: from + insert.length };
}

/** Comments the selected lines out, or back in when they all are already. */
export function toggleComment(text: string, selection: Selection, language?: string | null): Edit {
  const mark = LINE_COMMENT[language ?? ""] ?? "//";
  const { lines } = selectedLines(text, selection);
  const code = lines.filter((line) => line.trim());
  const remove = code.length > 0 && code.every((line) => line.trimStart().startsWith(mark));
  const column = Math.min(...code.map((line) => leading(line).length), Infinity);
  return replaceLines(text, selection, (line) => {
    if (!line.trim()) return line;
    if (!remove) return `${line.slice(0, column)}${mark} ${line.slice(column)}`;
    const at = line.indexOf(mark);
    const after = line.slice(at + mark.length);
    return line.slice(0, at) + (after.startsWith(" ") ? after.slice(1) : after);
  });
}
