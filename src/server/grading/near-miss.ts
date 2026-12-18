import { normalizeText } from "./normalize";

/**
 * A response that is not an accepted answer but is close enough that a person should decide.
 * Only used when the question opts in, and the result is `uncertain`, never `correct`: the
 * grader does not guess, it hands the decision to the owner (brief §12).
 *
 * Close means one of:
 * - the same answer in quotes or backticks (`'len'`, `` `len` ``),
 * - the same name written as a call (`len()` for `len`) or the other way round,
 * - a short phrase that names the answer as a whole word ("the len function"),
 * - one typo in an answer of five or more characters ("Immutible").
 *
 * Case follows the question: on a case-sensitive key "Len" is not close to "len".
 */
export function isNearMiss(given: string, accepted: string, caseSensitive: boolean): boolean {
  const g = normalizeText(given, caseSensitive);
  const a = normalizeText(accepted, caseSensitive);
  if (!g || !a || g === a) return false;

  const unquoted = g.replace(/^(['"`])(.*)\1$/, "$2");
  if (unquoted === a) return true;
  if (unquoted === `${a}()` || `${unquoted}()` === a) return true;

  // A short phrase only: a long answer that merely contains the word (or an instruction aimed at
  // the grader) is not close.
  if (
    g.length <= 40 &&
    new RegExp(`(^|[^\\p{L}\\p{N}_])${escape(a)}($|[^\\p{L}\\p{N}_])`, "u").test(g)
  ) {
    return true;
  }

  return a.length >= 5 && editDistanceAtMostOne(g, a);
}

function escape(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True when one insertion, deletion or substitution turns `a` into `b`. */
function editDistanceAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}
