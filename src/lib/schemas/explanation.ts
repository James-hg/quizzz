import { z } from "zod";
import type { HelpCitation } from "./assistance";

/**
 * "Why was I wrong?": an explanation of one stored answer. What the model must return is a
 * proposal: it is checked against the question before anyone sees it.
 */
export const explanationOutputSchema = z.strictObject({
  likelyThinking: z.string().trim().min(1).max(500),
  whyItFails: z.string().trim().min(1).max(800),
  checkNextTime: z.string().trim().min(1).max(300),
  citedSegmentIds: z.array(z.uuid()).max(20),
  sourceSupported: z.boolean(),
  uncertainty: z.string().trim().min(1).max(500).optional(),
});
export type ExplanationOutput = z.infer<typeof explanationOutputSchema>;

/** The answer to "Did this help?". */
export const explanationFeedbackSchema = z.strictObject({
  explanationId: z.uuid(),
  helpful: z.boolean(),
});
export type ExplanationFeedback = z.infer<typeof explanationFeedbackSchema>;

export type Explanation = {
  id: string;
  attemptId: string;
  likelyThinking: string;
  whyItFails: string;
  checkNextTime: string;
  citations: HelpCitation[];
  sourceSupported: boolean;
  uncertainty?: string;
  helpful: boolean | null;
};
