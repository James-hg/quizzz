import "server-only";
import { and, eq } from "drizzle-orm";
import type { ExtractResult } from "@/lib/schemas";
import type { Database } from "@/server/db";
import { importDraftItems, importDrafts, sourceDocuments } from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { ExtractError } from "@/server/extract/errors";
import { limitsFromEnv } from "@/server/extract/limits";
import { runExtraction } from "@/server/extract/registry";
import { deleteUnlinkedImages } from "@/server/images/service";
import {
  PermanentJobError,
  type ContentJob,
  type JobHandler,
  type StepOutcome,
} from "@/server/jobs/runner";
import { getStorage } from "@/server/storage";
import { prepareDraft } from "./drafts";
import { ensureImportersRegistered } from "./setup";
import type { ContentKind } from "./upload";
import { insertSegments, setExtractionStatus } from "./sources";

/** Passages saved per step. */
export const SEGMENTS_PER_STEP = 2000;

type Input = { draftId: string; extractor: string; kind?: ContentKind };
type Cursor =
  | { stage: "segments"; result: ExtractResult; next: number }
  | { stage: "finish"; result: ExtractResult };

async function load(db: Database, job: ContentJob) {
  const input = job.input as Input;
  const [row] = await db
    .select({ draft: importDrafts, document: sourceDocuments })
    .from(importDrafts)
    .innerJoin(sourceDocuments, eq(sourceDocuments.id, importDrafts.sourceDocumentId))
    .where(and(eq(importDrafts.id, input.draftId), eq(importDrafts.ownerId, job.ownerId)));
  if (!row) throw new PermanentJobError("This import no longer exists.");
  return { ...row, input };
}

const DONE: StepOutcome = { cursor: null, progress: 100, label: "Done", done: true };

/**
 * Reads a large upload in steps: extract the file, save its passages a batch at a time, then find
 * the questions and write the draft. Each step can be repeated after a crash: passages already
 * saved stay, and the draft is written once, under the job's lease.
 */
export const importJobHandler: JobHandler = {
  async step(ctx) {
    const { db, job } = ctx;
    const { draft, document, input } = await load(db, job);
    // Already written (a crash after the last step committed): nothing left to do.
    if (draft.status !== "processing") return DONE;
    const cursor = job.cursor as Cursor | null;
    const storage = getStorage();
    const limits = limitsFromEnv(getEnv());

    if (!cursor) {
      ensureImportersRegistered();
      const bytes = await storage.get(document.storageKey);
      let result: ExtractResult;
      try {
        result = await runExtraction(
          bytes,
          { filename: document.filename, mimeType: document.mimeType },
          limits,
        );
      } catch (error) {
        if (error instanceof ExtractError) throw new PermanentJobError(error.message);
        throw error;
      }
      return {
        cursor: { stage: "segments", result, next: 0 },
        progress: 30,
        label: "Saving passages",
        done: false,
      };
    }

    if (cursor.stage === "segments") {
      const { result, next } = cursor;
      const end = Math.min(next + SEGMENTS_PER_STEP, result.blocks.length);
      await insertSegments(db, document.id, result.blocks.slice(next, end), next);
      if (end >= result.blocks.length) {
        return {
          cursor: { stage: "finish", result },
          progress: 85,
          label: "Finding questions",
          done: false,
        };
      }
      return {
        cursor: { stage: "segments", result, next: end },
        progress: 30 + (55 * end) / result.blocks.length,
        label: `Saving passages (${end} of ${result.blocks.length})`,
        done: false,
      };
    }

    ensureImportersRegistered();
    const bytes = await storage.get(document.storageKey);
    const prepared = await prepareDraft(
      db,
      storage,
      job.ownerId,
      bytes,
      limits,
      cursor.result,
      input.extractor,
      input.kind ?? "both",
    );
    try {
      await db.transaction(async (tx) => {
        const database = tx as unknown as Database;
        await ctx.lockLease(database);
        await setExtractionStatus(database, document.id, "extracted");
        await database
          .update(importDrafts)
          .set({ status: "extracted", warnings: prepared.warnings, updatedAt: new Date() })
          .where(and(eq(importDrafts.id, draft.id), eq(importDrafts.status, "processing")));
        if (prepared.items.length > 0) {
          await database
            .insert(importDraftItems)
            .values(prepared.items.map((item) => ({ ...item, draftId: draft.id })));
        }
      });
    } catch (error) {
      // Do not leave the images of a draft that never saved.
      await deleteUnlinkedImages(db, storage, prepared.imageIds);
      throw error;
    }
    return DONE;
  },

  onFailed: (tx, job, message) => markFailed(tx, job, message),
  onCancelled: (tx, job) => markFailed(tx, job, "The import was cancelled."),
};

/** Shows a stopped job on its import, which keeps the file so the failure stays visible. */
async function markFailed(tx: Database, job: ContentJob, message: string) {
  const input = job.input as Input;
  const [draft] = await tx
    .update(importDrafts)
    .set({ status: "failed", errorMessage: message, updatedAt: new Date() })
    .where(and(eq(importDrafts.id, input.draftId), eq(importDrafts.status, "processing")))
    .returning({ sourceDocumentId: importDrafts.sourceDocumentId });
  if (draft) await setExtractionStatus(tx, draft.sourceDocumentId, "failed");
}
