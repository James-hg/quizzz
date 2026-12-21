import { z } from "zod";
import { idempotencyKeySchema } from "./session";

export const startGuidedSchema = z.object({ questionId: z.uuid() });

export const answerStepSchema = z.object({
  answer: z.string().min(1).max(2000),
  idempotencyKey: idempotencyKeySchema,
});

export const supportGuidedSchema = z.object({ action: z.enum(["reveal", "fade", "finish"]) });
