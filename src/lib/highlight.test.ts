import { describe, expect, it } from "vitest";
import { CODE_LANGUAGES, highlightCode } from "./highlight";

/** A short program per course language, with a keyword, a string and a number in it. */
const SNIPPETS: Record<(typeof CODE_LANGUAGES)[number], string> = {
  python: 'def total(xs):\n    return sum(xs) + 1  # "done"',
  java: 'public class Main {\n  public static void main(String[] a) { System.out.println("hi" + 1); }\n}',
  c: '#include <stdio.h>\nint main(void) { printf("%d\\n", 1); return 0; }',
  cpp: '#include <vector>\nint main() { std::vector<int> v{1}; return v.size() == 1 ? 0 : 1; } // "x"',
  javascript: 'const total = (xs) => xs.reduce((a, b) => a + b, 1); // "done"',
};

describe("highlightCode", () => {
  it.each(CODE_LANGUAGES)("highlights %s keywords, strings and numbers", (language) => {
    const html = highlightCode(SNIPPETS[language], language)!;
    expect(html).toContain('class="hljs-keyword"');
    expect(html).toMatch(/class="hljs-(string|comment)"/);
    expect(html).toContain('class="hljs-number"');
  });

  it("returns null for a language a course cannot have", () => {
    expect(highlightCode("SELECT 1", "sql")).toBeNull();
    expect(highlightCode("x = 1", null)).toBeNull();
  });

  it("escapes markup in the code, so the result is safe to set as HTML", () => {
    const html = highlightCode(
      'print("<script>alert(1)</script>")\n<img src=x onerror=alert(1)>',
      "python",
    )!;
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;script&gt;");
    // Nothing but highlight.js's own spans as tags.
    expect(html.match(/<(?!\/?span\b)[a-z]/gi)).toBeNull();
  });
});
