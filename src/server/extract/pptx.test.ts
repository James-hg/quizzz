import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildPptx } from "@/test/pptx";
import { DEFAULT_LIMITS, validateUpload } from "./limits";
import { extractPptx, pptxExtractor } from "./pptx";

const signal = new AbortController().signal;
const run = (bytes: Uint8Array) => extractPptx(Buffer.from(bytes), DEFAULT_LIMITS, signal);
const fixture = (name: string) => readFileSync(join(process.cwd(), "fixtures", "pptx", name));

describe("PPTX extractor", () => {
  it("follows the deck's slide order, not the file names", async () => {
    const r = await extractPptx(fixture("reordered.pptx"), DEFAULT_LIMITS, signal);
    expect(r.meta).toMatchObject({ format: "pptx", pageCount: 3 });
    expect(r.blocks.map((b) => [b.anchor.type === "slide" ? b.anchor.slide : 0, b.text])).toEqual([
      [1, "First to show"],
      [1, "Point C"],
      [1, "Speaker notes: Start here."],
      [2, "Second to show"],
      [2, "Point A"],
      [3, "Third to show"],
      [3, "Point B"],
    ]);
  });

  it("makes titles headings, body text list items, and notes separate paragraphs", async () => {
    const r = await run(
      buildPptx([
        {
          shapes: [{ title: "Loops" }, { body: ["Repeat things"] }, { text: "A text box" }],
          notes: "Say this aloud",
        },
      ]),
    );
    expect(r.blocks.map((b) => b.kind)).toEqual(["heading", "list_item", "paragraph", "paragraph"]);
    expect(r.blocks[3]!.text).toBe("Speaker notes: Say this aloud");
    expect(r.blocks.map((b) => b.anchor)).toEqual(
      [0, 1, 2, 3].map((index) => ({ type: "slide", slide: 1, index })),
    );
  });

  it("keeps bold runs, tables as rows, and skips slide numbers in notes", async () => {
    const r = await extractPptx(fixture("table-and-image.pptx"), DEFAULT_LIMITS, signal);
    const table = r.blocks.find((b) => b.kind === "table")!;
    expect(table.text).toBe("Type | Example\nint | 3\nstr | 'a'");
    const q = await extractPptx(fixture("quiz.pptx"), DEFAULT_LIMITS, signal);
    expect(q.blocks.filter((b) => b.runs?.some((x) => x.bold)).map((b) => b.text)).toEqual([
      "b) 0",
      "a) for",
    ]);
    expect(q.blocks.map((b) => b.text)).not.toContain("7");
  });

  it("records a picture as an asset and warns until it is kept", async () => {
    const r = await extractPptx(fixture("table-and-image.pptx"), DEFAULT_LIMITS, signal);
    expect(r.assets).toEqual([
      expect.objectContaining({
        mimeType: "image/png",
        entryName: "ppt/media/image1.png",
        alt: "A diagram of a list",
        anchor: expect.objectContaining({ type: "slide", slide: 1 }),
      }),
    ]);
    expect(r.warnings.map((w) => w.code)).toEqual(["image_dependency"]);
  });

  it("never fetches a linked picture", async () => {
    const r = await run(buildPptx([{ shapes: [{ text: "x" }, { image: true, external: true }] }]));
    expect(r.assets).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["image_dependency", "external_image"]);
  });

  it("says so when no slide has text", async () => {
    const r = await run(buildPptx([{ shapes: [{ image: true }] }]));
    expect(r.warnings.map((w) => w.code)).toContain("no_text_found");
  });

  it("rejects a ZIP that is not a presentation", async () => {
    const { zipSync, strToU8 } = await import("fflate");
    const zip = zipSync({ "hello.txt": strToU8("hi") });
    await expect(run(zip)).rejects.toMatchObject({ extractCode: "corrupt" });
  });

  it("registers for .pptx and passes upload validation", async () => {
    expect(pptxExtractor.canHandle({ filename: "a.pptx", mimeType: "" })).toBe(true);
    expect(pptxExtractor.canHandle({ filename: "a.pdf", mimeType: "" })).toBe(false);
    await expect(
      validateUpload(
        Buffer.from(fixture("quiz.pptx")),
        { filename: "quiz.pptx", mimeType: "" },
        DEFAULT_LIMITS,
      ),
    ).resolves.toBeDefined();
  });
});
