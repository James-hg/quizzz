import "server-only";
import { Corrupt } from "./errors";
import { extensionOf } from "./limits";
import { answerListHeader, endsAnswerBlock, startsAnswerBlock } from "./quiz-lines";
import type { Block, ExtractResult, Extractor, TextRun, Warning } from "./types";

/**
 * Text PDFs, read with pdfjs-dist in the Node runtime. Nothing in the file is run: scripts, forms
 * and external links are ignored and nothing is fetched.
 *
 * What it does, and how far to trust it:
 * - Text items are grouped into lines by their baseline, then into blocks (one per paragraph, list
 *   item or numbered question). A blank gap, a new "1." / "a)" marker, or a size change starts a
 *   new block. Reading order is the order in the file's content stream, sorted top to bottom; for
 *   a two-column page the left column is read before the right one, and the page gets a warning.
 * - Bold comes from the embedded font's own name ("Arial-BoldMT"). That is a hint, not a fact:
 *   fonts that are bold without saying so are missed. It is what lets a quiz mark answers in bold.
 * - Tables, equations and diagrams have no reliable reading order. Pages that look like a table
 *   are reported, not repaired.
 * - Pages with no text (scans, pictures of text) are reported. OCR is not supported.
 * - Pictures are not imported; the page is reported as depending on an image.
 * Page numbers are the PDF's own page order (1-based), so citations are real.
 */

const PDF_MIME = "application/pdf";

/** More pages than this is a book, not study material; the rest is left out with a warning. */
export const MAX_PDF_PAGES = 300;
/** More blocks than this in one file is not study material either. */
export const MAX_PDF_BLOCKS = 20_000;

const QUESTION_MARK = /^\s*(\d{1,3}[.)]|Q\s?\d{1,3}[.):])\s/;
const OPTION_MARK = /^\s*(\(?[A-Za-z][.)]|[•●▪◦\-–*])\s/;
const BOLD_FONT = /bold|black|heavy|semibold|demi/i;

type Piece = { str: string; x: number; y: number; size: number; bold: boolean };
type Line = { y: number; size: number; x: number; endX: number; cells: Piece[][] };

type PdfJs = typeof import("pdfjs-dist/legacy/build/pdf.mjs");
let pdfjs: Promise<PdfJs> | undefined;
function loadPdfJs() {
  pdfjs ??= import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjs;
}

/** Items of one page -> lines (top to bottom), each split into cells at wide horizontal gaps. */
function toLines(pieces: Piece[]): Line[] {
  const sorted = [...pieces].sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: Piece[][] = [];
  for (const piece of sorted) {
    const group = groups[groups.length - 1];
    if (group && Math.abs(group[0]!.y - piece.y) <= Math.max(2, piece.size * 0.3)) {
      group.push(piece);
    } else {
      groups.push([piece]);
    }
  }
  return groups.map((group) => {
    group.sort((a, b) => a.x - b.x);
    const cells: Piece[][] = [[]];
    let prevEnd = Number.NaN;
    for (const piece of group) {
      const width = piece.str.length * piece.size * 0.5;
      if (!Number.isNaN(prevEnd) && piece.x - prevEnd > piece.size * 2.5) cells.push([]);
      cells[cells.length - 1]!.push(piece);
      prevEnd = piece.x + width;
    }
    const size = Math.max(...group.map((p) => p.size));
    return {
      y: group[0]!.y,
      size,
      x: group[0]!.x,
      endX: prevEnd,
      cells,
    };
  });
}

function runsOf(pieces: Piece[]): TextRun[] {
  const runs: TextRun[] = [];
  for (const piece of pieces) {
    if (!piece.str) continue;
    const last = runs[runs.length - 1];
    const bold = piece.bold || undefined;
    if (last && Boolean(last.bold) === Boolean(bold)) last.text += piece.str;
    else runs.push({ text: piece.str, ...(bold ? { bold } : {}) });
  }
  return runs;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
};

/**
 * A page is "two column" when most of its lines have a left cell ending in the left half and a
 * right cell starting in the right half. Returns the x that separates them, if so.
 */
function columnSplit(lines: Line[], width: number): number | undefined {
  const wide = lines.filter((l) => l.cells.length >= 2);
  if (wide.length < 3 || wide.length < lines.length * 0.6) return undefined;
  const middle = width / 2;
  const splitLines = wide.filter((line) => {
    const first = line.cells[0]!;
    const last = line.cells[line.cells.length - 1]!;
    const firstEnd =
      first[first.length - 1]!.x + first[first.length - 1]!.str.length * line.size * 0.5;
    return firstEnd < middle * 1.1 && last[0]!.x > middle * 0.8;
  });
  return splitLines.length >= wide.length * 0.8 ? middle : undefined;
}

export async function extractPdf(buffer: Buffer, signal: AbortSignal): Promise<ExtractResult> {
  signal.throwIfAborted();
  const lib = await loadPdfJs();
  const loading = lib.getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    useSystemFonts: false,
    fontExtraProperties: true,
    enableXfa: false,
    stopAtErrors: false,
    verbosity: 0,
  });
  const onAbort = () => void loading.destroy();
  signal.addEventListener("abort", onAbort, { once: true });

  let doc;
  try {
    doc = await loading.promise;
  } catch (error) {
    signal.removeEventListener("abort", onAbort);
    signal.throwIfAborted();
    const name = (error as { name?: string }).name;
    if (name === "PasswordException") {
      throw new Corrupt("This PDF is password protected. Remove the password and try again.");
    }
    throw new Corrupt();
  }

  const blocks: Block[] = [];
  const warnings: Warning[] = [];
  const emptyPages: number[] = [];
  let truncated = false;
  try {
    const pageCount = doc.numPages;
    let title: string | undefined;
    try {
      const meta = await doc.getMetadata();
      const raw = (meta.info as { Title?: unknown } | undefined)?.Title;
      if (typeof raw === "string" && raw.trim()) title = raw.trim().slice(0, 200);
    } catch {
      // Metadata is optional.
    }

    if (pageCount > MAX_PDF_PAGES) {
      warnings.push({
        code: "page_limit",
        message: `This PDF has ${pageCount} pages. Only the first ${MAX_PDF_PAGES} were read.`,
      });
    }

    let blockIndex = 0;
    for (let pageNo = 1; pageNo <= Math.min(pageCount, MAX_PDF_PAGES); pageNo++) {
      signal.throwIfAborted();
      const page = await doc.getPage(pageNo);
      try {
        // The operator list must be read first: it loads the fonts whose names tell us what is bold.
        const operators = await page.getOperatorList();
        const content = await page.getTextContent();
        const imageOps = new Set<number>([
          lib.OPS.paintImageXObject,
          lib.OPS.paintInlineImageXObject,
          lib.OPS.paintImageMaskXObject,
        ]);
        const hasImage = operators.fnArray.some((fn) => imageOps.has(fn));

        const boldFonts = new Map<string, boolean>();
        const isBold = (fontName: string) => {
          let known = boldFonts.get(fontName);
          if (known === undefined) {
            let name = "";
            try {
              name = String((page.commonObjs.get(fontName) as { name?: string })?.name ?? "");
            } catch {
              name = "";
            }
            known = BOLD_FONT.test(name);
            boldFonts.set(fontName, known);
          }
          return known;
        };

        const pieces: Piece[] = [];
        for (const item of content.items) {
          if (!("str" in item) || !item.str) continue;
          const [a, , , d, e, f] = item.transform as number[];
          pieces.push({
            str: item.str,
            x: e!,
            y: f!,
            size: Math.abs(d!) || Math.abs(a!) || 10,
            bold: isBold(item.fontName),
          });
        }

        const here = { type: "pdf_page" as const, page: pageNo };
        if (pieces.every((p) => !p.str.trim())) {
          emptyPages.push(pageNo);
          warnings.push({
            code: "no_text_page",
            message: `Page ${pageNo} has no text that can be read. It may be a scan or a picture of text. Scanned pages need OCR, which is not supported.`,
            anchor: here,
          });
          continue;
        }
        if (hasImage) {
          warnings.push({
            code: "image_dependency",
            message: `Page ${pageNo} contains an image that was not imported. A question on this page may depend on it.`,
            anchor: here,
          });
        }

        const [x0, , x1] = page.view;
        const pageWidth = (x1 ?? 612) - (x0 ?? 0);
        const lines = toLines(pieces);
        const split = columnSplit(lines, pageWidth + (x0 ?? 0) * 2);

        let ordered: { line: Line; pieces: Piece[] }[];
        if (split !== undefined) {
          warnings.push({
            code: "multi_column",
            message: `Page ${pageNo} looks like two columns. The left column was read first, then the right. Check the order.`,
            anchor: here,
          });
          const left = lines.map((line) => ({
            line,
            pieces: line.cells.flat().filter((p) => p.x < split),
          }));
          const right = lines.map((line) => ({
            line,
            pieces: line.cells.flat().filter((p) => p.x >= split),
          }));
          ordered = [...left, ...right].filter((entry) => entry.pieces.length > 0);
        } else {
          ordered = lines.map((line) => ({ line, pieces: line.cells.flat() }));
          if (lines.filter((l) => l.cells.length >= 3).length >= 2) {
            warnings.push({
              code: "table_layout",
              message: `Page ${pageNo} looks like it has a table or aligned columns. Cells are joined in a row, so check them against the PDF.`,
              anchor: here,
            });
          }
        }

        const bodySize = median(pieces.map((p) => p.size));
        let open: { pieces: Piece[]; size: number; lastY: number; lineHeight: number } | undefined;
        let previous = "";
        const flush = () => {
          if (!open) return;
          const runs = runsOf(open.pieces);
          const text = runs
            .map((r) => r.text)
            .join("")
            .replace(/[ \t]+/g, " ")
            .trim();
          if (text) {
            const heading = open.size >= bodySize * 1.25 && text.length < 120;
            if (blocks.length >= MAX_PDF_BLOCKS) {
              truncated = true;
            } else {
              const trimmed = runs.map((r) => ({ ...r, text: r.text.replace(/[ \t]+/g, " ") }));
              blocks.push({
                id: `pdf-${blockIndex}`,
                kind: heading ? "heading" : "paragraph",
                text,
                ...(trimmed.some((r) => r.bold) && !heading ? { runs: trimmed } : {}),
                anchor: { ...here, index: blockIndex },
              });
              blockIndex++;
            }
          }
          open = undefined;
        };

        for (const { line, pieces: linePieces } of ordered) {
          const text = linePieces.map((p) => p.str).join("");
          if (!text.trim()) continue;
          const startsItem =
            QUESTION_MARK.test(text) ||
            OPTION_MARK.test(text) ||
            startsAnswerBlock(text) ||
            Boolean(answerListHeader(text)) ||
            endsAnswerBlock(previous);
          previous = text;
          const gap = open ? Math.abs(open.lastY - line.y) : 0;
          const bigGap = open ? gap > Math.max(open.lineHeight, line.size) * 1.7 : false;
          const sizeChange = open ? Math.abs(open.size - line.size) > bodySize * 0.15 : false;
          if (open && (startsItem || bigGap || sizeChange)) flush();
          if (!open) {
            open = { pieces: [], size: line.size, lastY: line.y, lineHeight: line.size * 1.2 };
          } else {
            // A wrapped line continues the block after a space.
            open.pieces.push({ ...linePieces[0]!, str: " ", bold: false });
            open.lineHeight = Math.max(open.lineHeight, gap);
          }
          open.pieces.push(...linePieces);
          open.lastY = line.y;
        }
        flush();
      } finally {
        page.cleanup();
      }
    }

    if (truncated) {
      warnings.push({
        code: "block_limit",
        message: `This PDF has more than ${MAX_PDF_BLOCKS} paragraphs. The rest was left out.`,
      });
    }
    if (blocks.length === 0 && emptyPages.length > 0) {
      warnings.push({
        code: "no_text_found",
        message:
          "No text could be read from this PDF. It looks like scanned pages, and scanned pages need OCR, which is not supported.",
      });
    }

    return {
      blocks,
      assets: [],
      warnings,
      meta: { format: "pdf", ...(title ? { title } : {}), pageCount },
    };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof Corrupt) throw error;
    throw new Corrupt();
  } finally {
    signal.removeEventListener("abort", onAbort);
    await loading.destroy().catch(() => undefined);
  }
}

export const pdfExtractor: Extractor = {
  name: "pdf",
  formats: [{ extension: "pdf", label: "PDF with text (.pdf)" }],
  canHandle: (file) =>
    extensionOf(file.filename) === "pdf" && (!file.detectedMime || file.detectedMime === PDF_MIME),
  extract: (buffer, _limits, signal) => extractPdf(buffer, signal),
};
