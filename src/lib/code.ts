/** A fill-in-the-blank marker in a code snippet: three or more underscores. */
export const BLANK_MARKER = /_{3,}/g;

/** How many blank markers a snippet has. */
export function countBlankMarkers(code: string | null | undefined): number {
  return code ? (code.match(BLANK_MARKER) ?? []).length : 0;
}

/**
 * Shows each blank marker as a numbered slot (`[1]`, `[2]`, …) so it lines up with the inputs
 * labelled "Blank 1", "Blank 2". Snippets without markers come back unchanged.
 */
export function numberBlanks(code: string, first = 1): string {
  let n = first - 1;
  return code.replace(BLANK_MARKER, () => `[${++n}]`);
}
