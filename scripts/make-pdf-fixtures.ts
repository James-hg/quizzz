// Generates the PDF fixtures used by the extractor tests. Original content, no PDF library.
// Run: npm run fixtures:pdf
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPdf, column } from "../src/test/pdf";

const OUT = join(process.cwd(), "fixtures", "pdf");
mkdirSync(OUT, { recursive: true });

const files: Record<string, Parameters<typeof buildPdf>[0]> = {
  // A single-column quiz: the right option of each question is bold.
  "mcq-single-column.pdf": [
    {
      texts: column([
        "1. Which keyword starts a loop over items?",
        { text: "a) for", bold: true },
        "b) def",
        "2. What does len([]) return?",
        { text: "a) 0", bold: true },
        "b) 1",
      ]),
    },
  ],
  // Two columns of notes on one page.
  "two-column.pdf": [
    {
      texts: [
        ...column(["Left one", "Left two", "Left three", "Left four"], 72, 700, 40),
        ...column(["Right one", "Right two", "Right three", "Right four"], 330, 700, 40),
      ],
    },
  ],
  // A page that is only a picture: nothing to read.
  "image-only.pdf": [{ image: true }],
};

for (const [name, pages] of Object.entries(files)) {
  writeFileSync(join(OUT, name), buildPdf(pages));
  console.log(`wrote fixtures/pdf/${name}`);
}
