import "server-only";
import { posix } from "node:path";
import { XMLParser } from "fast-xml-parser";
import { Corrupt } from "./errors";
import { IMAGE_MIME } from "./docx";
import { extensionOf } from "./limits";
import type {
  Asset,
  Block,
  ExtractAnchor,
  ExtractLimits,
  ExtractResult,
  Extractor,
  TextRun,
  UploadedFile,
  Warning,
} from "./types";
import { inspectZip, readZipEntries } from "./zip";

/**
 * PowerPoint (.pptx) extractor, read straight from the OOXML parts in the ZIP.
 *
 * - **Order and numbers:** the slide list in `ppt/presentation.xml` and its relationships give the
 *   real order, not the file names. The slide number is the position in that list (1-based), as
 *   PowerPoint shows it. Hidden slides are kept.
 * - **Text:** titles become headings; text in body placeholders, and paragraphs with a bullet,
 *   become list items; other text is paragraphs. Tables become one block per table, one line per
 *   row, cells joined with " | ". Nesting depth is not kept (a quiz is detected by its "1." and
 *   "a)" prefixes and bold, not by indent).
 * - **Bold** is the run's own `b` attribute. Bold set only by the slide master or layout is not seen.
 * - **Speaker notes** are separate blocks after the slide's own, the first starting "Speaker notes:".
 * - **Pictures** are recorded as assets with the slide's position, so a question's picture can be
 *   kept; every picture also gets an `image_dependency` warning until it is kept.
 * - Layout, shapes' positions, animations, charts, SmartArt and embedded objects are not read, and
 *   no visual fidelity is implied. External links and linked pictures are never fetched. Macros
 *   (`.pptm`) are not accepted. Nothing is executed.
 */

const PPTX_MIME = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export const MAX_SLIDES = 500;
export const MAX_PPTX_BLOCKS = 20_000;

type XNode = Record<string, unknown>;

const parser = new XMLParser({
  preserveOrder: true,
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true,
  trimValues: false,
  parseTagValue: false,
  parseAttributeValue: false,
});

function parseXml(bytes: Uint8Array): XNode[] {
  const text = new TextDecoder("utf-8").decode(bytes).replace(/^\uFEFF/, "");
  // Legitimate PowerPoint parts never declare entities or a DTD; refuse them (XXE, entity bombs).
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Corrupt();
  try {
    return parser.parse(text) as XNode[];
  } catch {
    throw new Corrupt();
  }
}

const tagOf = (node: XNode): string => Object.keys(node).find((k) => k !== ":@") ?? "";
const kids = (node: XNode): XNode[] => {
  const value = node[tagOf(node)];
  return Array.isArray(value) ? (value as XNode[]) : [];
};
const attr = (node: XNode | undefined, name: string): string | undefined =>
  (node?.[":@"] as Record<string, string> | undefined)?.[`@_${name}`];
const child = (node: XNode, tag: string): XNode | undefined =>
  kids(node).find((n) => tagOf(n) === tag);
const rootOf = (bytes: Uint8Array, tag: string) => parseXml(bytes).find((n) => tagOf(n) === tag);

function findDeep(nodes: XNode[], tag: string): XNode | undefined {
  for (const node of nodes) {
    if (tagOf(node) === tag) return node;
    const found = findDeep(kids(node), tag);
    if (found) return found;
  }
  return undefined;
}

type Rel = { id: string; type: string; target: string; external: boolean };

function readRels(bytes: Uint8Array | undefined): Map<string, Rel> {
  const rels = new Map<string, Rel>();
  const root = bytes && rootOf(bytes, "Relationships");
  if (!root) return rels;
  for (const rel of kids(root).filter((n) => tagOf(n) === "Relationship")) {
    const id = attr(rel, "Id");
    const target = attr(rel, "Target");
    if (id && target) {
      rels.set(id, {
        id,
        type: attr(rel, "Type") ?? "",
        target,
        external: attr(rel, "TargetMode")?.toLowerCase() === "external",
      });
    }
  }
  return rels;
}

/** A relationship target as a path inside the ZIP. */
function resolve(fromDir: string, target: string): string {
  return target.startsWith("/") ? target.slice(1) : posix.normalize(posix.join(fromDir, target));
}

const relsPathOf = (part: string) => `${posix.dirname(part)}/_rels/${posix.basename(part)}.rels`;

// ---------------------------------------------------------------- text frames

const isOn = (value: string | undefined) => value === "1" || value?.toLowerCase() === "true";

type Paragraph = { runs: TextRun[]; bulleted: boolean };

function readParagraph(p: XNode): Paragraph {
  const runs: TextRun[] = [];
  const push = (text: string, bold: boolean) => {
    if (!text) return;
    const last = runs[runs.length - 1];
    if (last && Boolean(last.bold) === bold) last.text += text;
    else runs.push({ text, ...(bold ? { bold } : {}) });
  };
  const pPr = child(p, "pPr");
  const bulleted =
    !!pPr && !child(pPr, "buNone") && (!!child(pPr, "buChar") || !!child(pPr, "buAutoNum"));
  for (const part of kids(p)) {
    const tag = tagOf(part);
    if (tag === "r" || tag === "fld") {
      const bold = isOn(attr(child(part, "rPr"), "b"));
      const t = child(part, "t");
      const text = t
        ? kids(t)
            .map((n) => (typeof n["#text"] === "string" ? (n["#text"] as string) : ""))
            .join("")
        : "";
      push(text, bold);
    } else if (tag === "br") {
      push(" ", false);
    }
  }
  return { runs, bulleted };
}

const paragraphsOf = (txBody: XNode): Paragraph[] =>
  kids(txBody)
    .filter((n) => tagOf(n) === "p")
    .map(readParagraph);

const textOf = (runs: TextRun[]) => runs.map((r) => r.text).join("");

type Emit = {
  kind: Block["kind"];
  text: string;
  runs?: TextRun[];
  image?: { relId: string; alt?: string };
};

/** The shapes of a slide or notes page in drawing order (groups are entered). */
function* shapes(tree: XNode): Generator<XNode> {
  for (const node of kids(tree)) {
    const tag = tagOf(node);
    if (tag === "grpSp") yield* shapes(node);
    else if (tag === "sp" || tag === "graphicFrame" || tag === "pic") yield node;
  }
}

function emitShape(shape: XNode, notes: boolean): Emit[] {
  const tag = tagOf(shape);
  if (tag === "pic") {
    const blip = findDeep(kids(shape), "blip");
    const relId = attr(blip, "embed") ?? attr(blip, "link");
    const alt = attr(findDeep(kids(shape), "cNvPr"), "descr")?.trim();
    return relId && !notes ? [{ kind: "paragraph", text: "", image: { relId, alt } }] : [];
  }
  if (tag === "graphicFrame") {
    const table = findDeep(kids(shape), "tbl");
    if (!table || notes) return [];
    const rows = kids(table)
      .filter((n) => tagOf(n) === "tr")
      .map((tr) =>
        kids(tr)
          .filter((n) => tagOf(n) === "tc")
          .map((tc) => {
            const body = child(tc, "txBody");
            return body
              ? paragraphsOf(body)
                  .map((p) => textOf(p.runs).trim())
                  .filter(Boolean)
                  .join(" ")
              : "";
          })
          .join(" | "),
      )
      .filter((row) => row.replace(/[ |]/g, "") !== "");
    return rows.length > 0 ? [{ kind: "table", text: rows.join("\n") }] : [];
  }

  const txBody = child(shape, "txBody");
  if (!txBody) return [];
  const ph = findDeep(kids(child(shape, "nvSpPr") ?? {}), "ph");
  const phType = ph ? (attr(ph, "type") ?? "body") : undefined;
  if (notes && phType !== "body") return [];
  if (phType === "sldNum" || phType === "dt" || phType === "ftr") return [];
  const isTitle = phType === "title" || phType === "ctrTitle";
  const out: Emit[] = [];
  for (const paragraph of paragraphsOf(txBody)) {
    const text = textOf(paragraph.runs).replace(/\s+/g, " ").trim();
    if (!text) continue;
    const runs = paragraph.runs.map((r) => ({ ...r, text: r.text.replace(/\s+/g, " ") }));
    if (isTitle) {
      out.push({ kind: "heading", text });
    } else {
      const listed = paragraph.bulleted || phType === "body";
      out.push({ kind: listed ? "list_item" : "paragraph", text, runs });
    }
  }
  return out;
}

export async function extractPptx(
  buffer: Buffer,
  limits: ExtractLimits,
  signal: AbortSignal,
): Promise<ExtractResult> {
  const entries = inspectZip(buffer, limits);
  const sizeByName = new Map(entries.map((e) => [e.name, e.declaredSize]));
  if (!sizeByName.has("ppt/presentation.xml")) {
    throw new Corrupt("This is not a valid PowerPoint file.");
  }

  const parts = readZipEntries(
    buffer,
    limits,
    (name) =>
      name === "ppt/presentation.xml" ||
      name === "ppt/_rels/presentation.xml.rels" ||
      /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(name) ||
      /^ppt\/slides\/_rels\/[^/]+\.rels$/.test(name),
  );
  signal.throwIfAborted();

  const presentation = rootOf(parts.get("ppt/presentation.xml")!, "presentation");
  const idList = presentation ? child(presentation, "sldIdLst") : undefined;
  if (!idList) throw new Corrupt("This is not a valid PowerPoint file.");
  const presentationRels = readRels(parts.get("ppt/_rels/presentation.xml.rels"));

  const warnings: Warning[] = [];
  const slidePaths: string[] = [];
  for (const entry of kids(idList).filter((n) => tagOf(n) === "sldId")) {
    const rel = presentationRels.get(attr(entry, "id") ?? "");
    if (!rel || rel.external) continue;
    const path = resolve("ppt", rel.target);
    if (path.startsWith("ppt/") && sizeByName.has(path)) slidePaths.push(path);
  }
  if (slidePaths.length === 0)
    warnings.push({ code: "no_slides", message: "This file has no slides." });
  if (slidePaths.length > MAX_SLIDES) {
    warnings.push({
      code: "slide_limit",
      message: `This deck has ${slidePaths.length} slides. Only the first ${MAX_SLIDES} were read.`,
    });
  }

  const blocks: Block[] = [];
  const assets: Asset[] = [];
  let truncated = false;

  for (const [i, slidePath] of slidePaths.slice(0, MAX_SLIDES).entries()) {
    signal.throwIfAborted();
    const slide = i + 1;
    const bytes = parts.get(slidePath);
    if (!bytes) continue;
    const root = rootOf(bytes, "sld");
    const tree = root && child(root, "cSld") && child(child(root, "cSld")!, "spTree");
    if (!tree) continue;
    const slideDir = posix.dirname(slidePath);
    const rels = readRels(parts.get(relsPathOf(slidePath)));

    let firstOfSlide = blocks.length;
    const add = (emit: Emit, idPrefix: string) => {
      if (blocks.length >= MAX_PPTX_BLOCKS) {
        truncated = true;
        return;
      }
      const index = blocks.length;
      const anchor: ExtractAnchor = { type: "slide", slide, index };
      if (emit.image) {
        const rel = rels.get(emit.image.relId);
        const anchorAt: ExtractAnchor = {
          type: "slide",
          slide,
          index: Math.max(firstOfSlide, blocks.length - 1),
        };
        warnings.push({
          code: "image_dependency",
          message: `Slide ${slide} contains an image that was not imported. A question on this slide may depend on it.`,
          anchor: anchorAt,
        });
        if (!rel || rel.external) {
          warnings.push({
            code: "external_image",
            message: "A linked image was not fetched.",
            anchor: anchorAt,
          });
          return;
        }
        const path = resolve(slideDir, rel.target);
        if (!path.startsWith("ppt/")) return;
        assets.push({
          id: `img-${assets.length + 1}`,
          mimeType: IMAGE_MIME[extensionOf(path)] ?? "application/octet-stream",
          sizeBytes: sizeByName.get(path) ?? 0,
          anchor: anchorAt,
          entryName: path,
          ...(emit.image.alt ? { alt: emit.image.alt } : {}),
        });
        return;
      }
      blocks.push({
        id: `${idPrefix}-${index}`,
        kind: emit.kind,
        text: emit.text,
        ...(emit.runs?.some((r) => r.bold) ? { runs: emit.runs } : {}),
        anchor,
      });
    };

    for (const shape of shapes(tree))
      for (const emit of emitShape(shape, false)) add(emit, `s${slide}`);
    firstOfSlide = blocks.length;

    // Speaker notes: separate blocks after the slide's own text.
    const notesRel = [...rels.values()].find((r) => r.type.endsWith("/notesSlide") && !r.external);
    const notesPath = notesRel ? resolve(slideDir, notesRel.target) : undefined;
    const notesBytes = notesPath ? parts.get(notesPath) : undefined;
    const notesRoot = notesBytes && rootOf(notesBytes, "notes");
    const notesTree =
      notesRoot && child(notesRoot, "cSld") && child(child(notesRoot, "cSld")!, "spTree");
    if (notesTree) {
      let first = true;
      for (const shape of shapes(notesTree)) {
        for (const emit of emitShape(shape, true)) {
          add(
            {
              ...emit,
              kind: "paragraph",
              text: first ? `Speaker notes: ${emit.text}` : emit.text,
              runs: undefined,
            },
            `s${slide}-notes`,
          );
          first = false;
        }
      }
    }
  }

  if (truncated) {
    warnings.push({
      code: "block_limit",
      message: `This deck has more than ${MAX_PPTX_BLOCKS} text blocks. The rest was left out.`,
    });
  }
  if (blocks.length === 0 && slidePaths.length > 0) {
    warnings.push({
      code: "no_text_found",
      message: "No text was found on any slide. Text inside pictures cannot be read.",
    });
  }
  return {
    blocks,
    assets,
    warnings,
    meta: { format: "pptx", pageCount: Math.min(slidePaths.length, MAX_SLIDES) },
  };
}

export const pptxExtractor: Extractor = {
  name: "pptx",
  formats: [{ extension: "pptx", label: "PowerPoint (.pptx)" }],
  canHandle(file: UploadedFile): boolean {
    if (extensionOf(file.filename) !== "pptx") return false;
    return (
      !file.detectedMime ||
      file.detectedMime === PPTX_MIME ||
      file.detectedMime === "application/zip"
    );
  },
  extract: extractPptx,
};
