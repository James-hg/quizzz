import "server-only";
import { sourceCodeExtractors } from "./code";
import { docxExtractor } from "./docx";
import { pdfExtractor } from "./pdf";
import { pptxExtractor } from "./pptx";
import { findExtractor, registerExtractor } from "./registry";
import { markdownExtractor, textExtractor } from "./text";
import type { Extractor } from "./types";

const BUILT_IN: Extractor[] = [
  docxExtractor,
  pdfExtractor,
  pptxExtractor,
  textExtractor,
  markdownExtractor,
  ...sourceCodeExtractors,
];

/** Registers the built-in extractors. Safe to call more than once. */
export function registerDefaultExtractors(): void {
  for (const extractor of BUILT_IN) {
    const extension = extractor.formats?.[0]?.extension ?? "";
    if (!findExtractor({ filename: `x.${extension}`, mimeType: "" })) registerExtractor(extractor);
  }
}
