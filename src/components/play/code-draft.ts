/**
 * Code a student is writing, kept in this browser tab until they submit it, so a reload or a pause
 * does not lose it. `sessionStorage` goes when the tab closes, and nothing is sent anywhere.
 */
const PREFIX = "quizzz:code:";

export function draftKey(sessionId: string, questionId: string, pass: number): string {
  return `${PREFIX}${sessionId}:${questionId}:${pass}`;
}

// Storage can be full, or refused in private browsing. Losing the draft is then all that happens.
export function readDraft(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keeps `code`, or forgets it when it is what the student was given (`original`). */
export function saveDraft(key: string, code: string, original: string): void {
  try {
    if (code === original) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, code);
  } catch {}
}

export function clearDraft(key: string): void {
  try {
    sessionStorage.removeItem(key);
  } catch {}
}
