import { STATE_LABELS, type EvidenceState, type Summary } from "@/server/progress/evidence";
import { formatDate } from "@/lib/labels";

const ORDER: EvidenceState[] = ["delayed_recall", "independent", "with_support", "not_practiced"];

/** One group (topic, type or set): how many questions are in each state, and the counts behind it. */
export function ProgressRow({ name, summary }: { name: string; summary: Summary }) {
  return (
    <li className="stack-sm">
      <h3>{name}</h3>
      {summary.questions === 0 ? (
        <p className="small muted">No questions can be practiced here yet.</p>
      ) : (
        <>
          <p className="small">
            {ORDER.filter((s) => summary.states[s] > 0)
              .map((s) => `${STATE_LABELS[s]}: ${summary.states[s]}`)
              .join(" · ")}{" "}
            <span className="muted">(of {summary.questions})</span>
          </p>
          <p className="small muted">
            Independent answers: {summary.independent} · With help: {summary.assisted}
            {summary.newProblems ? ` · New problems solved first try: ${summary.newProblems}` : ""}
            {summary.selfChecked ? ` · Self-checked code passes: ${summary.selfChecked}` : ""}
          </p>
          {summary.lastAt ? (
            <p className="small muted">
              Practiced {formatDate(summary.firstAt)} to {formatDate(summary.lastAt)}
            </p>
          ) : null}
          {summary.outdated ? (
            <p className="small">
              {summary.outdated} earlier answer{summary.outdated === 1 ? "" : "s"} not counted: the
              question&apos;s answer has changed since.
            </p>
          ) : null}
        </>
      )}
    </li>
  );
}
