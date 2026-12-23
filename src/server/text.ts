/**
 * PostgreSQL cannot store a NUL character or half of a surrogate pair in `text` or `jsonb`. Text
 * pasted from a PDF can carry them, and they are invisible, so a student could not find and remove
 * them: they are taken out instead of being refused. Nothing else is changed.
 */
export function cleanText(text: string): string {
  // With the `u` flag a whole pair (an emoji) is one character, so only lone halves match.
  return text.replace(/\0|\p{Surrogate}/gu, "");
}

/** Request fields that are checked exactly as typed, and never stored as text. */
const PASSWORD_FIELDS = new Set(["password", "currentPassword", "newPassword"]);

const isContainer = (value: unknown): value is object =>
  Array.isArray(value) ||
  (typeof value === "object" &&
    value !== null &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value)));

/**
 * `cleanText` on every string and object key in parsed JSON or an extraction result. Password
 * fields at the top level are left alone, as are values that are not plain data (bytes, dates).
 */
export function cleanDeep<T>(value: T): T {
  if (typeof value === "string") return cleanText(value) as T;
  if (!isContainer(value)) return value;
  const empty = (from: object): object => (Array.isArray(from) ? [] : {});
  const result = empty(value);
  // A loop, not recursion: a deeply nested body must not overflow the stack.
  const waiting: [from: object, to: object][] = [[value, result]];
  while (waiting.length > 0) {
    const [from, to] = waiting.pop()!;
    for (const [key, child] of Object.entries(from)) {
      let copy: unknown = child;
      if (from === value && PASSWORD_FIELDS.has(key)) {
        copy = child;
      } else if (typeof child === "string") {
        copy = cleanText(child);
      } else if (isContainer(child)) {
        copy = empty(child);
        waiting.push([child, copy as object]);
      }
      // Defined, not assigned, so a key such as "__proto__" stays an ordinary key.
      Object.defineProperty(to, Array.isArray(to) ? key : cleanText(key), {
        value: copy,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
  }
  return result as T;
}
