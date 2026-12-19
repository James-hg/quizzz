import { isQuestionType } from "@/lib/exercise-types";
import type { AnswerKey, QuestionResponse } from "@/lib/schemas";
import { normalizeText, outputLines } from "./normalize";
import { GRADERS, type GradingOutcome } from "./types";

export type { GradingOutcome };

export type Gradable = {
  type: string;
  answerKey: AnswerKey;
};

/**
 * Deterministic grading, delegated to the exercise type's grader. Anything it cannot judge
 * reliably (unknown type, no usable key, or a response whose shape does not match the key) is
 * "uncertain", never "incorrect".
 */
export function gradeResponse(question: Gradable, response: QuestionResponse): GradingOutcome {
  const key = question.answerKey;
  // No usable key (e.g. an imported question whose answer could not be determined): never guess.
  if (key.kind === "unresolved") return "uncertain";
  if (!isQuestionType(question.type)) return "uncertain";
  return GRADERS[question.type](key, response);
}

/** The key as it may be shown to the student after they have submitted. */
export function revealAnswer(key: AnswerKey) {
  if (key.kind === "options")
    return { kind: "options" as const, correctOptionIds: key.correctOptionIds };
  if (key.kind === "unresolved") return { kind: "unresolved" as const };
  if (key.kind === "text") return { kind: "text" as const, accepted: key.accepted };
  if (key.kind === "reference") return { kind: "reference" as const, solution: key.solution };
  if (key.kind === "code_fix") {
    return { kind: "code_fix" as const, bugLines: key.bugLines, fixes: key.fixes };
  }
  if (key.kind === "order") {
    return { kind: "order" as const, lineIds: key.lineIds, indents: key.indents };
  }
  return { kind: "blanks" as const, blanks: key.blanks };
}

export { normalizeText, outputLines };
