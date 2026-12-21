/**
 * What a student's answers show, derived from the attempts themselves. Pure. Only a first,
 * scored, server-checked answer without help counts as solving something independently, the same
 * rule as the review schedule. Answers to a version of a question whose answer key has since
 * changed are set aside and counted as such. These states are records, not a score or a forecast.
 */

export type EvidenceState = "not_practiced" | "with_support" | "independent" | "delayed_recall";

export const STATE_LABELS: Record<EvidenceState, string> = {
  not_practiced: "Not practiced",
  with_support: "Learning with support",
  independent: "Solved independently",
  delayed_recall: "Recalled after a delay",
};

export type AttemptFact = {
  pass: number;
  outcome: "correct" | "incorrect" | "uncertain";
  role: string;
  checker: "server" | "self";
  assisted: boolean;
  /** The student's local calendar day, `YYYY-MM-DD`. */
  day: string;
  at: Date;
  /** False when the answer key has changed since this answer was graded. */
  current: boolean;
};

export type QuestionEvidence = {
  state: EvidenceState;
  /** Answers that still count, including retries and practice. */
  attempts: number;
  independent: number;
  assisted: number;
  /** Code runs that passed in the student's own browser: shown apart, never counted. */
  selfChecked: number;
  /** Answers set aside because the answer key changed since. */
  outdated: number;
  firstAt: Date | null;
  lastAt: Date | null;
  /** The day of the first answer that counts. */
  firstDay: string | null;
  /** The first answer ever to this question was an independent success, and on which day. */
  firstTryDay: string | null;
};

const isIndependent = (a: AttemptFact) =>
  a.pass === 1 &&
  a.role === "scored" &&
  a.checker === "server" &&
  a.outcome === "correct" &&
  !a.assisted;

export function questionEvidence(facts: readonly AttemptFact[]): QuestionEvidence {
  const all = [...facts].sort((a, b) => a.at.getTime() - b.at.getTime());
  const counted = all.filter((a) => a.current);
  const independent = counted.filter(isIndependent);
  // A success is a delayed check only when nothing of this question was seen earlier that day.
  const delayed = independent.filter(
    (a) =>
      a.day > (independent[0]?.day ?? a.day) &&
      !all.some((other) => other.day === a.day && other.at < a.at),
  );
  const state: EvidenceState = delayed.length
    ? "delayed_recall"
    : independent.length
      ? "independent"
      : counted.length
        ? "with_support"
        : "not_practiced";
  const first = all[0];
  return {
    state,
    attempts: counted.length,
    independent: independent.length,
    assisted: counted.filter((a) => a.assisted && a.outcome === "correct").length,
    selfChecked: counted.filter((a) => a.checker === "self" && a.outcome === "correct").length,
    outdated: all.length - counted.length,
    firstAt: counted[0]?.at ?? null,
    lastAt: counted.at(-1)?.at ?? null,
    firstDay: counted[0]?.day ?? null,
    firstTryDay: first && first.current && isIndependent(first) ? first.day : null,
  };
}

export type Summary = {
  questions: number;
  states: Record<EvidenceState, number>;
  independent: number;
  assisted: number;
  selfChecked: number;
  outdated: number;
  /** New problems solved on the first try, after the group had been practised on an earlier day. */
  newProblems: number;
  firstAt: Date | null;
  lastAt: Date | null;
};

export function summarize(items: readonly QuestionEvidence[]): Summary {
  const states = { not_practiced: 0, with_support: 0, independent: 0, delayed_recall: 0 };
  const times = items.flatMap((i) => [i.firstAt, i.lastAt]).filter((d): d is Date => d !== null);
  const startDay = items
    .map((i) => i.firstDay)
    .filter((d): d is string => d !== null)
    .sort()[0];
  for (const item of items) states[item.state] += 1;
  const total = (key: "independent" | "assisted" | "selfChecked" | "outdated") =>
    items.reduce((sum, i) => sum + i[key], 0);
  return {
    questions: items.length,
    states,
    independent: total("independent"),
    assisted: total("assisted"),
    selfChecked: total("selfChecked"),
    outdated: total("outdated"),
    newProblems: startDay
      ? items.filter((i) => i.firstTryDay !== null && i.firstTryDay > startDay).length
      : 0,
    firstAt: times.length ? new Date(Math.min(...times.map((d) => d.getTime()))) : null,
    lastAt: times.length ? new Date(Math.max(...times.map((d) => d.getTime()))) : null,
  };
}
