import { z } from "zod";

export const REPORT_REASONS = ["wrong_answer", "unclear", "broken", "other"] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  wrong_answer: "The answer is wrong",
  unclear: "The question is unclear",
  broken: "Something is broken or missing",
  other: "Something else",
};

export const reportSchema = z.object({
  reason: z.enum(REPORT_REASONS),
  details: z.string().trim().max(1000).default(""),
});

export const resolveReportSchema = z.object({ action: z.enum(["fixed", "dismiss"]) });

export const overrideSchema = z.object({
  outcome: z.enum(["correct", "incorrect"]),
  reason: z.string().trim().min(1, "Say why.").max(500),
});
export type OverrideInput = z.infer<typeof overrideSchema>;
