/** NFC, trim, collapse runs of whitespace; lowercase unless the question is case sensitive. */
export function normalizeText(value: string, caseSensitive: boolean): string {
  const collapsed = value.normalize("NFC").trim().replace(/\s+/g, " ");
  return caseSensitive ? collapsed : collapsed.toLowerCase();
}

/**
 * Lines of program output: line endings unified, trailing whitespace ignored on every line, and
 * trailing blank lines dropped. Leading and inner whitespace stay significant.
 */
export function outputLines(value: string, caseSensitive: boolean): string[] {
  const lines = value
    .normalize("NFC")
    .split(/\r\n|\r|\n/)
    .map((line) => line.replace(/\s+$/, ""))
    .map((line) => (caseSensitive ? line : line.toLowerCase()));
  while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

/**
 * A short answer as written in a sentence: a full stop, exclamation or question mark after a
 * word is dropped ("Immutable." is "immutable"). After a digit it is kept, because in code `3.`
 * and `3` are different values.
 */
export function normalizeShortAnswer(value: string, caseSensitive: boolean): string {
  return normalizeText(value, caseSensitive).replace(/(?<=\p{L})[.!?]+$/u, "");
}

/**
 * Program output compared exactly: only line endings are unified and one final newline is
 * ignored (nobody types it). Trailing spaces and blank lines count.
 */
export function exactOutput(value: string, caseSensitive: boolean): string {
  const unified = value
    .normalize("NFC")
    .replace(/\r\n|\r/g, "\n")
    .replace(/\n$/, "");
  return caseSensitive ? unified : unified.toLowerCase();
}
