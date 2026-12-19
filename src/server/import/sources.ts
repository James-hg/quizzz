import "server-only";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Anchor, Block, ExtractAnchor } from "@/lib/schemas";
import type { Database } from "@/server/db";
import { sourceDocuments, sourceSegments } from "@/server/db/schema";

type SegmentKind = (typeof sourceSegments.$inferInsert)["kind"];

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Extractor anchors -> the stored source anchor. Never invents Word page numbers. */
export function toSourceAnchor(anchor: ExtractAnchor): Anchor {
  switch (anchor.type) {
    case "docx_paragraph":
      return { paragraphIndex: anchor.index, headingPath: anchor.headingPath };
    case "pdf_page":
      return { page: anchor.page };
    case "slide":
      return { slide: anchor.slide };
    case "line":
      return {
        line: anchor.line,
        ...(anchor.endLine && anchor.endLine !== anchor.line ? { endLine: anchor.endLine } : {}),
        ...(anchor.headingPath?.length ? { headingPath: anchor.headingPath } : {}),
      };
    case "row":
      return { paragraphIndex: anchor.row };
  }
}

const SEGMENT_KINDS: Record<Block["kind"], SegmentKind> = {
  heading: "heading",
  paragraph: "paragraph",
  list_item: "list_item",
  table: "table",
  slide: "slide",
  page: "page",
  code: "code",
};

const CHUNK = 500;

/**
 * Stores extracted blocks as ordered source segments. Segment ordinal = block position, counted
 * from `firstOrdinal` when a content job stores a long document in parts. Storing a part again
 * (a step repeated after a crash) leaves the segments already there unchanged.
 */
export async function insertSegments(
  db: Database,
  sourceDocumentId: string,
  blocks: Block[],
  firstOrdinal = 0,
) {
  for (let start = 0; start < blocks.length; start += CHUNK) {
    await db
      .insert(sourceSegments)
      .values(
        blocks.slice(start, start + CHUNK).map((block, offset) => ({
          sourceDocumentId,
          ordinal: firstOrdinal + start + offset,
          kind: SEGMENT_KINDS[block.kind],
          text: block.text,
          anchor: toSourceAnchor(block.anchor),
        })),
      )
      .onConflictDoNothing({ target: [sourceSegments.sourceDocumentId, sourceSegments.ordinal] });
  }
}

export async function setExtractionStatus(
  db: Database,
  sourceDocumentId: string,
  status: "pending" | "extracted" | "failed",
) {
  await db
    .update(sourceDocuments)
    .set({ extractionStatus: status })
    .where(eq(sourceDocuments.id, sourceDocumentId));
}
