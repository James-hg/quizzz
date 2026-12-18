"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { LANGUAGE_LABELS } from "@/lib/labels";
import { numberBlanks } from "@/lib/code";

const CodeLanguageContext = createContext<string | null>(null);

/** Sets the course language for every CodeBlock inside, so pages need not pass it down. */
export function CodeLanguageProvider({
  language,
  children,
}: {
  language: string | null | undefined;
  children: ReactNode;
}) {
  return (
    <CodeLanguageContext.Provider value={language ?? null}>{children}</CodeLanguageContext.Provider>
  );
}

type Props = {
  code: string;
  /** The course language. Defaults to the nearest CodeLanguageProvider; without one, plain. */
  language?: string | null;
  /** Show `___` markers as numbered slots, for fill-in-the-blank questions. */
  numberedBlanks?: boolean;
  /** The number of the first blank in this code (after any in the prompt). */
  firstBlank?: number;
};

/**
 * A read-only code block. It renders as plain text first and adds syntax highlighting once the
 * highlighter has loaded, so the code is readable even if that never happens. Wide lines scroll
 * inside the block, never the page, and the block can be scrolled with the keyboard.
 */
export function CodeBlock({
  code,
  language: explicit,
  numberedBlanks = false,
  firstBlank = 1,
}: Props) {
  const fromContext = useContext(CodeLanguageContext);
  const language = explicit === undefined ? fromContext : explicit;
  const shown = numberedBlanks ? numberBlanks(code, firstBlank) : code;
  const [html, setHtml] = useState<{ source: string; html: string } | null>(null);

  useEffect(() => {
    if (!language) return;
    let cancelled = false;
    // Loaded on demand so pages without code never download the highlighter.
    void import("@/lib/highlight").then(({ highlightCode }) => {
      const result = highlightCode(shown, language);
      if (!cancelled && result !== null) setHtml({ source: shown, html: result });
    });
    return () => {
      cancelled = true;
    };
  }, [shown, language]);

  const label = language ? `${LANGUAGE_LABELS[language] ?? language} code` : "Code";
  const highlighted = html && html.source === shown ? html.html : null;
  return (
    <pre className="code" tabIndex={0} aria-label={label}>
      {highlighted !== null ? (
        // Safe: highlight.js escapes the code and only adds its own span elements.
        <code className="hljs" dangerouslySetInnerHTML={{ __html: highlighted }} />
      ) : (
        <code>{shown}</code>
      )}
    </pre>
  );
}
