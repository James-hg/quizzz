import type { CheckResultView } from "@/lib/client/types";

/** Plain-language names for the content checks, shared by the review queue and the editor. */
export const CHECK_LABEL: Record<CheckResultView["name"], string> = {
  schema_valid: "Question is well formed",
  supported_type: "Question type is supported",
  correct_option_count: "Right number of correct options",
  source_ids: "Cited passages exist and are yours",
  excerpt_fidelity: "Quoted words appear in the passage",
  explanation_answer_agreement: "Explanation names the same answer",
  imported_key_agreement: "Same answer as the imported question",
};

/** Checks that must not fail before AI-proposed or sample content can be approved. */
export const REQUIRED_CHECK_NAMES = new Set<CheckResultView["name"]>([
  "schema_valid",
  "supported_type",
  "correct_option_count",
  "source_ids",
  "excerpt_fidelity",
  "explanation_answer_agreement",
]);

/** The label for a check name from an API error, or the raw name if it is unknown. */
export function checkLabel(name: string): string {
  return (CHECK_LABEL as Record<string, string>)[name] ?? name;
}
