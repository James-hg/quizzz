import hljs from "highlight.js/lib/core";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import java from "highlight.js/lib/languages/java";
import javascript from "highlight.js/lib/languages/javascript";
import python from "highlight.js/lib/languages/python";

/** The languages a course can use. Matches the `course_language` database enum. */
export const CODE_LANGUAGES = ["python", "java", "c", "cpp", "javascript"] as const;
export type CodeLanguage = (typeof CODE_LANGUAGES)[number];

// Only the five course languages are bundled, not highlight.js's full set.
hljs.registerLanguage("python", python);
hljs.registerLanguage("java", java);
hljs.registerLanguage("c", c);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("javascript", javascript);

export function isCodeLanguage(value: unknown): value is CodeLanguage {
  return typeof value === "string" && (CODE_LANGUAGES as readonly string[]).includes(value);
}

/**
 * Highlighted HTML for a piece of code, or null when the language is unknown. highlight.js
 * escapes the input and only adds `<span class="hljs-…">` elements, so the result is safe to set
 * as HTML; the tests check that markup in the code comes out as text.
 */
export function highlightCode(code: string, language: string | null | undefined): string | null {
  if (!isCodeLanguage(language)) return null;
  return hljs.highlight(code, { language, ignoreIllegals: true }).value;
}
