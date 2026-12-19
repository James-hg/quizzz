// Generates the PPTX fixtures used by the extractor tests. Original content, no PowerPoint needed.
// Run: npm run fixtures:pptx
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildPptx, type DeckSlide } from "../src/test/pptx";

const OUT = join(process.cwd(), "fixtures", "pptx");
mkdirSync(OUT, { recursive: true });

const quiz: DeckSlide[] = [
  {
    shapes: [
      { title: "Quiz: lists" },
      { text: "1. What does len([]) return?" },
      { text: "a) 1" },
      { text: "b) 0", bold: true },
    ],
    notes: "Ask the room before revealing.",
  },
  {
    shapes: [
      { title: "Quiz: loops" },
      { text: "2. Which keyword starts a loop over items?" },
      { text: "a) for", bold: true },
      { text: "b) def" },
    ],
  },
];

const files: Record<string, Uint8Array> = {
  "quiz.pptx": buildPptx(quiz),
  // Slide files are named in one order, but the deck shows them 3, 1, 2.
  "reordered.pptx": buildPptx(
    [
      { shapes: [{ title: "Second to show" }, { body: ["Point A"] }] },
      { shapes: [{ title: "Third to show" }, { body: ["Point B"] }] },
      { shapes: [{ title: "First to show" }, { body: ["Point C"] }], notes: "Start here." },
    ],
    [3, 1, 2],
  ),
  "table-and-image.pptx": buildPptx([
    {
      shapes: [
        { title: "Types" },
        {
          table: [
            ["Type", "Example"],
            ["int", "3"],
            ["str", "'a'"],
          ],
        },
        { image: true, alt: "A diagram of a list" },
      ],
    },
  ]),
};

for (const [name, bytes] of Object.entries(files)) {
  writeFileSync(join(OUT, name), bytes);
  console.log(`wrote fixtures/pptx/${name}`);
}
