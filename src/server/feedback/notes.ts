import "server-only";
import type { RevisionLike } from "@/lib/exercise-types";
import { statesChoiceLetter } from "@/lib/exercise-types/choice-order";
import type { QuestionResponse, ShownNote } from "@/lib/schemas";
import type { GradingOutcome } from "@/server/grading";
import {
  exactOutput,
  normalizeShortAnswer,
  normalizeText,
  outputLines,
} from "@/server/grading/normalize";
import type { Disclosure } from "@/server/sessions/reveal";
import { leaksAnswer } from "@/server/tutor/leak";

/**
 * The notes a person wrote about one answer. Only notes for what the student actually answered
 * are ever returned, and while a retry is still to come only those that do not give it away.
 */

export type { ShownNote };

/** A typed answer as the grader compares it. */
function asGraded(revision: RevisionLike, value: string): string {
  const key = revision.answerKey;
  if (key.kind === "blanks") return normalizeText(value, key.caseSensitive);
  if (key.kind !== "text") return value;
  if (revision.type !== "output_prediction") return normalizeShortAnswer(value, key.caseSensitive);
  return key.exactWhitespace
    ? exactOutput(value, key.caseSensitive)
    : outputLines(value, key.caseSensitive).join("\n");
}

/** The notes that fit a response, however much may be shown of them. */
export function matchingNotes(revision: RevisionLike, response: QuestionResponse): ShownNote[] {
  const notes = revision.answerNotes;
  const key = revision.answerKey;
  if (!notes) return [];

  if (key.kind === "options" && response.kind === "options") {
    const correct = new Set(key.correctOptionIds);
    const several = revision.type === "mcq_multi";
    return [...new Set(response.selectedOptionIds)].flatMap((id) => {
      const note = notes.choices?.[id];
      if (!note || correct.has(id)) return [];
      return [several ? { note, optionId: id } : { note }];
    });
  }
  if (key.kind === "text" && response.kind === "text") {
    const given = asGraded(revision, response.text);
    const found = notes.answers?.find((a) => asGraded(revision, a.answer) === given);
    return found ? [{ note: found.note }] : [];
  }
  if (key.kind === "blanks" && response.kind === "blanks") {
    return key.blanks.flatMap((accepted, i) => {
      const given = asGraded(revision, response.values[i] ?? "");
      // A blank that was filled in correctly has nothing wrong to talk about.
      if (accepted.some((a) => asGraded(revision, a) === given)) return [];
      const found = notes.answers?.find(
        (a) => a.blank === i && asGraded(revision, a.answer) === given,
      );
      return found ? [{ note: found.note, blank: i + 1 }] : [];
    });
  }
  return [];
}

/** The notes for a stored attempt, as far as they may be shown. The stored grade decides. */
export function notesForAttempt(
  revision: RevisionLike,
  attempt: { response: unknown; gradingOutcome: GradingOutcome },
  disclosure: Disclosure,
): ShownNote[] {
  if (disclosure === "none" || attempt.gradingOutcome === "correct") return [];
  const notes = matchingNotes(revision, attempt.response as QuestionResponse);
  if (disclosure === "full") return notes;
  // Which of several picks was wrong is part of the answer while a retry is to come.
  if (revision.type === "mcq_multi") return [];
  return notes.filter(
    ({ note }) =>
      !leaksAnswer(note, revision.answerKey, revision.options) &&
      !(revision.options.length > 0 && statesChoiceLetter(note)),
  );
}
