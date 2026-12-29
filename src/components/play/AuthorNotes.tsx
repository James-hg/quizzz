import type { PlayQuestion } from "@/lib/client/types";
import type { ShownNote } from "@/lib/schemas/answer-notes";

/** What the question's author wrote about the answer just given. */
export function AuthorNotes({
  notes,
  question,
}: {
  notes: ShownNote[] | undefined;
  question: PlayQuestion | null;
}) {
  if (!notes?.length) return null;
  const about = ({ optionId, blank }: ShownNote) => {
    if (blank) return `Blank ${blank}: `;
    const choice = question?.options.find((o) => o.id === optionId)?.text;
    return choice ? `“${choice}”: ` : "";
  };
  return (
    <div className="stack-sm" role="group" aria-label="Note on your answer">
      <p className="small">
        <strong>Note on your answer</strong>
      </p>
      {notes.map((shown, i) => (
        <p key={i} className="small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          {about(shown)}
          {shown.note}
        </p>
      ))}
    </div>
  );
}
