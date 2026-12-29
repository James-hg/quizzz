import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { drainFileDeletions } from "@/server/account/service";
import type { Database } from "@/server/db";
import {
  importDraftItems,
  importDrafts,
  pendingFileDeletions,
  solutionSteps,
  sourceDocuments,
  sourceSegments,
} from "@/server/db/schema";
import { conflict, notFound } from "@/server/http/errors";
import { queueUnlinkedImages } from "@/server/images/service";
import { cancelJob } from "@/server/jobs/runner";
import { ensureJobHandlersRegistered } from "@/server/jobs/setup";
import type { StorageAdapter } from "@/server/storage/types";
import { getImport, getOwnedDraft } from "./drafts";

/**
 * Removing what was uploaded. Stored files go through the deletion queue: the key is queued in the
 * transaction that lets go of it, so a failed delete is tried again later.
 */

/** Locks the draft, so publishing and removing cannot both win. */
async function lockDraft(db: Database, userId: string, draftId: string) {
  const [draft] = await db
    .select()
    .from(importDrafts)
    .where(and(eq(importDrafts.id, draftId), eq(importDrafts.ownerId, userId)))
    .for("update");
  if (!draft) throw notFound("Import not found");
  return draft;
}

const published = () =>
  conflict(
    "This import was published, so it stays. You can remove its uploaded file instead.",
    "published",
  );

/**
 * Deletes an import that was never published: its draft, passages, pictures and uploaded file.
 * Questions already written from its passages keep their text and lose the link.
 */
export async function deleteImport(
  db: Database,
  storage: StorageAdapter,
  userId: string,
  draftId: string,
): Promise<void> {
  const draft = await getOwnedDraft(db, userId, draftId);
  if (draft.status === "published") throw published();
  // Stop a file that is still being read, so nothing more is written for it.
  if (draft.status === "processing" && draft.jobId) {
    ensureJobHandlersRegistered();
    await cancelJob(db, userId, draft.jobId).catch((error: unknown) => {
      if ((error as { code?: string }).code !== "job_finished") throw error;
    });
  }

  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const locked = await lockDraft(database, userId, draftId);
    if (locked.status === "published") throw published();
    const items = await database
      .select({ payload: importDraftItems.payload })
      .from(importDraftItems)
      .where(eq(importDraftItems.draftId, draftId));
    const imageIds = items.flatMap(({ payload }) =>
      payload.kind === "question" && payload.image ? [payload.image.imageId] : [],
    );
    // The draft, its items and the passages go with the document.
    const [document] = await database
      .delete(sourceDocuments)
      .where(eq(sourceDocuments.id, locked.sourceDocumentId))
      .returning({
        storageKey: sourceDocuments.storageKey,
        fileRemovedAt: sourceDocuments.fileRemovedAt,
      });
    if (document && !document.fileRemovedAt) {
      await database
        .insert(pendingFileDeletions)
        .values({ storageKey: document.storageKey })
        .onConflictDoNothing();
    }
    await queueUnlinkedImages(database, imageIds);
  });
  await drainFileDeletions(db, storage);
}

/**
 * Removes the uploaded file of a published import, with the passages read from it. The questions
 * and their answers stay; their source passages can no longer be opened. Safe to repeat.
 */
export async function removeImportFile(
  db: Database,
  storage: StorageAdapter,
  userId: string,
  draftId: string,
  now: Date = new Date(),
) {
  await db.transaction(async (tx) => {
    const database = tx as unknown as Database;
    const draft = await lockDraft(database, userId, draftId);
    if (draft.status !== "published") {
      throw conflict(
        "This import was never published. Delete the import instead.",
        "not_published",
      );
    }
    const [document] = await database
      .select()
      .from(sourceDocuments)
      .where(eq(sourceDocuments.id, draft.sourceDocumentId))
      .for("update");
    if (!document || document.fileRemovedAt) return;

    // Worked solutions keep their steps; only the citations of the removed passages go, or they
    // could never be saved again.
    const removed = sql`select ${sourceSegments.id} from ${sourceSegments}
                        where ${sourceSegments.sourceDocumentId} = ${document.id}`;
    await database
      .update(solutionSteps)
      .set({
        sourceSegmentIds: sql`array(select s from unnest(${solutionSteps.sourceSegmentIds}) as s
                                    where s not in (${removed}))`,
      })
      .where(sql`${solutionSteps.sourceSegmentIds} && array(${removed})`);
    // Links from questions to these passages go with them.
    await database.delete(sourceSegments).where(eq(sourceSegments.sourceDocumentId, document.id));
    await database
      .update(sourceDocuments)
      .set({ fileRemovedAt: now })
      .where(eq(sourceDocuments.id, document.id));
    await database
      .insert(pendingFileDeletions)
      .values({ storageKey: document.storageKey })
      .onConflictDoNothing();
  });
  await drainFileDeletions(db, storage);
  return getImport(db, userId, draftId);
}
