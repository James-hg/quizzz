import "server-only";
import { importJobHandler } from "@/server/import/job";
import { suggestConceptsHandler } from "@/server/concepts/suggest";
import { generateQuestionsHandler } from "@/server/generation/material";
import { registerJobHandler } from "./runner";

/** Registers the handler for every job type. Safe to call repeatedly. */
export function ensureJobHandlersRegistered() {
  registerJobHandler("import_extract", importJobHandler);
  registerJobHandler("generate_questions", generateQuestionsHandler);
  registerJobHandler("suggest_concepts", suggestConceptsHandler);
}
