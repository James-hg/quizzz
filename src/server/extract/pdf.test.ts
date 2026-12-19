import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPdf, column } from "@/test/pdf";
import { DEFAULT_LIMITS, validateUpload } from "./limits";
import { extractPdf, pdfExtractor } from "./pdf";

const signal = new AbortController().signal;
const run = (pages: Parameters<typeof buildPdf>[0]) => extractPdf(buildPdf(pages), signal);

describe("PDF extractor", () => {
  it("reads a single-column quiz with page anchors and bold answers", async () => {
    const r = await run([
      {
        texts: column([
          "1. Which keyword starts a loop over items?",
          "a) for",
          { text: "b) while", bold: true },
          "c) def",
          "",
          "2. What does len([1, 2]) return?",
          { text: "a) 2", bold: true },
          "b) 3",
        ]),
      },
      { texts: column(["3. Page two question?", { text: "a) yes", bold: true }, "b) no"]) },
    ]);
    expect(r.meta).toMatchObject({ format: "pdf", pageCount: 2 });
    expect(r.blocks.map((b) => b.text)).toEqual([
      "1. Which keyword starts a loop over items?",
      "a) for",
      "b) while",
      "c) def",
      "2. What does len([1, 2]) return?",
      "a) 2",
      "b) 3",
      "3. Page two question?",
      "a) yes",
      "b) no",
    ]);
    expect(r.blocks.map((b) => b.anchor)).toEqual(
      r.blocks.map((_, i) =>
        expect.objectContaining({ type: "pdf_page", page: i < 7 ? 1 : 2, index: i }),
      ),
    );
    const bold = r.blocks.filter((b) => b.runs?.some((run) => run.bold)).map((b) => b.text);
    expect(bold).toEqual(["b) while", "a) 2", "a) yes"]);
    expect(r.warnings).toEqual([]);
  });

  it("joins wrapped lines into one block and splits on a large gap", async () => {
    const r = await run([
      {
        texts: [
          ...column(["A loop repeats a block", "once per item in a list."], 72, 740, 14),
          ...column(["A new paragraph far below."], 72, 600),
        ],
      },
    ]);
    expect(r.blocks.map((b) => b.text)).toEqual([
      "A loop repeats a block once per item in a list.",
      "A new paragraph far below.",
    ]);
  });

  it("treats a much larger line as a heading", async () => {
    const r = await run([
      {
        texts: [
          { x: 72, y: 740, text: "Chapter on loops", size: 22 },
          ...column(["Body text follows here.", "More body text here."], 72, 700),
        ],
      },
    ]);
    expect(r.blocks[0]).toMatchObject({ kind: "heading", text: "Chapter on loops" });
    expect(r.blocks[1]!.kind).toBe("paragraph");
  });

  it("warns about a two-column page and reads the left column first", async () => {
    const left = column(["Left one", "Left two", "Left three", "Left four"], 72, 700, 40);
    const right = column(["Right one", "Right two", "Right three", "Right four"], 330, 700, 40);
    const r = await run([{ texts: [...left, ...right] }]);
    expect(r.warnings.map((w) => w.code)).toEqual(["multi_column"]);
    expect(r.warnings[0]!.anchor).toMatchObject({ type: "pdf_page", page: 1 });
    expect(r.blocks.map((b) => b.text)).toEqual([
      "Left one",
      "Left two",
      "Left three",
      "Left four",
      "Right one",
      "Right two",
      "Right three",
      "Right four",
    ]);
  });

  it("reports an image-only page, not silent empty output", async () => {
    const r = await run([{ texts: column(["1. Text page?", "a) x"]) }, { image: true }]);
    expect(r.blocks).toHaveLength(2);
    const w = r.warnings.find((x) => x.code === "no_text_page")!;
    expect(w.anchor).toMatchObject({ type: "pdf_page", page: 2 });
    expect(w.message).toMatch(/OCR/);
  });

  it("says so when the whole file has no text", async () => {
    const r = await run([{ image: true }]);
    expect(r.blocks).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["no_text_page", "no_text_found"]);
  });

  it("flags a page that has both text and a picture", async () => {
    const r = await run([{ texts: column(["See the figure below."]), image: true }]);
    expect(r.warnings.map((w) => w.code)).toEqual(["image_dependency"]);
    expect(r.assets).toEqual([]);
  });

  it("rejects a damaged file as corrupt", async () => {
    const bytes = buildPdf([{ texts: column(["x"]) }]).subarray(0, 40);
    await expect(extractPdf(Buffer.from(bytes), signal)).rejects.toMatchObject({
      extractCode: "corrupt",
    });
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(
      extractPdf(buildPdf([{ texts: column(["x"]) }]), controller.signal),
    ).rejects.toThrow("stop");
  });

  it("registers for .pdf files only", async () => {
    expect(pdfExtractor.canHandle({ filename: "a.pdf", mimeType: "" })).toBe(true);
    expect(pdfExtractor.canHandle({ filename: "a.docx", mimeType: "" })).toBe(false);
    const bytes = buildPdf([{ texts: column(["x"]) }]);
    await expect(
      validateUpload(bytes, { filename: "a.pdf", mimeType: "application/pdf" }, DEFAULT_LIMITS),
    ).resolves.toMatchObject({ detectedMime: "application/pdf" });
  });
});

describe("PDF fixtures on disk", () => {
  it.each([
    ["mcq-single-column.pdf", 6, []],
    ["two-column.pdf", 8, ["multi_column"]],
    ["image-only.pdf", 0, ["no_text_page", "no_text_found"]],
  ])("%s", async (name, blocks, codes) => {
    const file = readFileSync(join(process.cwd(), "fixtures", "pdf", name));
    const r = await extractPdf(file, signal);
    expect(r.blocks).toHaveLength(blocks);
    expect(r.warnings.map((w) => w.code)).toEqual(codes);
  });
});
