/** The most of a failed test's output that is kept with an answer. */
export const MAX_OUTPUT_KEPT = 500;

/**
 * A program's output, made safe to keep: long output is shortened and says so, and characters
 * the database cannot store (NUL, half of a surrogate pair) are taken out. The browser does this
 * before submitting and the server does it again.
 */
export function shortenOutput(value: string): { got: string; shortened: boolean } {
  // With the `u` flag a whole pair (an emoji) is one character, so only lone halves match.
  const clean = (text: string) => text.replace(/\0|\p{Surrogate}/gu, "");
  const whole = clean(value);
  // Cleaned again, because the cut may fall inside a pair.
  return whole.length <= MAX_OUTPUT_KEPT
    ? { got: whole, shortened: false }
    : { got: clean(whole.slice(0, MAX_OUTPUT_KEPT)), shortened: true };
}
