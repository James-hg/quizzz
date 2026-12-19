import { z } from "zod";

export const extractAnchorSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("docx_paragraph"),
    index: z.number().int().nonnegative(),
    headingPath: z.array(z.string()).default([]),
  }),
  z.object({
    type: z.literal("pdf_page"),
    page: z.number().int().positive(),
    /** Position of the block in the whole document, so a detector can tell which come first. */
    index: z.number().int().nonnegative().optional(),
  }),
  z.object({
    type: z.literal("slide"),
    slide: z.number().int().positive(),
    /** Position of the block in the whole deck, so a detector can tell which come first. */
    index: z.number().int().nonnegative().optional(),
  }),
  z.object({
    type: z.literal("line"),
    line: z.number().int().positive(),
    /** The last line of a block that spans several (a paragraph, a function). */
    endLine: z.number().int().positive().optional(),
    /** Markdown headings the block sits under. */
    headingPath: z.array(z.string()).optional(),
  }),
  z.object({
    type: z.literal("row"),
    sheet: z.string().nullable(),
    row: z.number().int().positive(),
  }),
]);

export const textRunSchema = z.object({
  text: z.string(),
  bold: z.boolean().optional(),
  italic: z.boolean().optional(),
  code: z.boolean().optional(),
});

export const blockKindSchema = z.enum([
  "heading",
  "paragraph",
  "list_item",
  "table",
  "slide",
  "page",
  "code",
]);

export const blockSchema = z.object({
  id: z.string().min(1),
  kind: blockKindSchema,
  text: z.string(),
  runs: z.array(textRunSchema).optional(),
  listLevel: z.number().int().nonnegative().optional(),
  /** For a code block: the programming language, when known (a fence label or file extension). */
  language: z.string().max(40).optional(),
  anchor: extractAnchorSchema,
});

export const assetSchema = z.object({
  id: z.string().min(1),
  mimeType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  anchor: extractAnchorSchema.optional(),
  /** Where the bytes are inside the source file (a ZIP entry name), so an importer can read them. */
  entryName: z.string().optional(),
  /** The description the author gave the image in the document, if any. */
  alt: z.string().optional(),
});

export const warningSchema = z.object({
  code: z.string().min(1),
  message: z.string(),
  anchor: extractAnchorSchema.optional(),
});

export const extractMetaSchema = z.object({
  format: z.string(),
  title: z.string().optional(),
  pageCount: z.number().int().nonnegative().optional(),
});

export const extractResultSchema = z.object({
  blocks: z.array(blockSchema),
  assets: z.array(assetSchema),
  warnings: z.array(warningSchema),
  meta: extractMetaSchema,
});

export type ExtractAnchor = z.infer<typeof extractAnchorSchema>;
export type TextRun = z.infer<typeof textRunSchema>;
export type Block = z.infer<typeof blockSchema>;
export type Asset = z.infer<typeof assetSchema>;
export type Warning = z.infer<typeof warningSchema>;
export type ExtractResult = z.infer<typeof extractResultSchema>;
