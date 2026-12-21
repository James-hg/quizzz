import { z } from "zod";
import { responseSchema } from "./response";

export const startLessonSchema = z.object({ conceptId: z.uuid() });

export const predictionSchema = z.discriminatedUnion("answer", [
  z.object({ answer: z.literal("predicted"), response: responseSchema }),
  z.object({ answer: z.literal("unsure") }),
  z.object({ answer: z.literal("skipped") }),
]);
export type PredictionInput = z.infer<typeof predictionSchema>;
