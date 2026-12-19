import "server-only";
import { importJobHandler } from "@/server/import/job";
import { registerJobHandler } from "./runner";

/** Registers the handler for every job type. Safe to call repeatedly. */
export function ensureJobHandlersRegistered() {
  registerJobHandler("import_extract", importJobHandler);
}
