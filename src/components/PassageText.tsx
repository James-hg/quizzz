/**
 * A source passage as plain text. Imported material is untrusted, so it is only ever rendered
 * as text (React escapes it): never as HTML or Markdown. Code keeps its line breaks and indents.
 */
export function PassageText({
  text,
  kind,
  className,
}: {
  text: string;
  kind?: string;
  className?: string;
}) {
  if (kind === "code") {
    return (
      <pre className={["passage-code", className].filter(Boolean).join(" ")}>
        <code>{text}</code>
      </pre>
    );
  }
  return <blockquote className={className}>{text}</blockquote>;
}
