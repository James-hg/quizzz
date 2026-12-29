import { z } from "zod";

export const FEEDBACK_KINDS = ["broken", "confusing", "idea", "like"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const FEEDBACK_KIND_LABELS: Record<FeedbackKind, string> = {
  broken: "Something is broken",
  confusing: "Something is confusing",
  idea: "An idea",
  like: "Something I like",
};

export const FEEDBACK_STATUSES = ["new", "seen", "planned", "done"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  new: "New",
  seen: "Seen",
  planned: "Planned",
  done: "Done",
};

export const FEEDBACK_MAX_LENGTH = 2000;
export const FEEDBACK_PER_DAY = 10;

export const feedbackSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  message: z.string().trim().min(1, "Write a message.").max(FEEDBACK_MAX_LENGTH),
  mayEmail: z.boolean().default(false),
  /** The page the student came from, if they chose to include it. */
  page: z.string().max(500).optional(),
  /** Made by the browser for one message, so sending it twice stores one. */
  clientKey: z.uuid(),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;
