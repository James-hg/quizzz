/** A tiny .pptx writer for tests and fixtures. Original content only. */
import { strToU8, zipSync } from "fflate";

export type DeckShape =
  | { title: string }
  | { body: (string | { text: string; bold?: boolean })[] }
  | { text: string; bold?: boolean }
  | { table: string[][] }
  | { image: true; alt?: string; external?: boolean };
export type DeckSlide = { shapes: DeckShape[]; notes?: string };

export const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

const run = (text: string, bold?: boolean) =>
  `<a:r><a:rPr lang="en-US"${bold ? ' b="1"' : ""}/><a:t>${esc(text)}</a:t></a:r>`;
const para = (text: string, bold?: boolean, bullet = false) =>
  `<a:p>${bullet ? '<a:pPr><a:buChar char="•"/></a:pPr>' : ""}${run(text, bold)}</a:p>`;
const sp = (id: number, ph: string, paragraphs: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="S${id}"/><p:cNvSpPr/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${paragraphs}</p:txBody></p:sp>`;

/**
 * `order` lists which slide files (1-based, as named in the ZIP) appear in the deck and in what
 * order, so a deck can be built with its slides reordered. Defaults to file order.
 */
export function buildPptx(slides: DeckSlide[], order?: number[]): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const put = (name: string, content: string | Uint8Array) => {
    files[name] = typeof content === "string" ? strToU8(content) : content;
  };
  put(
    "[Content_Types].xml",
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>',
  );
  put(
    "_rels/.rels",
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
  );
  const shown = order ?? slides.map((_, i) => i + 1);
  put(
    "ppt/presentation.xml",
    `<?xml version="1.0"?><p:presentation ${NS}><p:sldIdLst>${shown.map((n, i) => `<p:sldId id="${256 + i}" r:id="rIdS${n}"/>`).join("")}</p:sldIdLst></p:presentation>`,
  );
  put(
    "ppt/_rels/presentation.xml.rels",
    `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slides.map((_, i) => `<Relationship Id="rIdS${i + 1}" Type="${REL}/slide" Target="slides/slide${i + 1}.xml"/>`).join("")}</Relationships>`,
  );
  put("ppt/media/image1.png", PNG_1X1);

  for (const [i, slide] of slides.entries()) {
    const n = i + 1;
    let id = 2;
    const rels: string[] = [];
    const xml = slide.shapes
      .map((shape) => {
        id++;
        if ("title" in shape) return sp(id, '<p:ph type="title"/>', para(shape.title));
        if ("body" in shape) {
          return sp(
            id,
            '<p:ph idx="1"/>',
            shape.body
              .map((b) => (typeof b === "string" ? para(b) : para(b.text, b.bold)))
              .join(""),
          );
        }
        if ("text" in shape) return sp(id, "", para(shape.text, shape.bold));
        if ("table" in shape) {
          const rows = shape.table
            .map(
              (row) =>
                `<a:tr>${row.map((c) => `<a:tc><a:txBody><a:bodyPr/>${para(c)}</a:txBody></a:tc>`).join("")}</a:tr>`,
            )
            .join("");
          return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="T"/></p:nvGraphicFramePr><a:graphic><a:graphicData><a:tbl>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
        }
        const relId = `rIdI${id}`;
        rels.push(
          shape.external
            ? `<Relationship Id="${relId}" Type="${REL}/image" Target="https://example.test/x.png" TargetMode="External"/>`
            : `<Relationship Id="${relId}" Type="${REL}/image" Target="../media/image1.png"/>`,
        );
        return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="P" descr="${esc(shape.alt ?? "")}"/></p:nvPicPr><p:blipFill><a:blip r:${shape.external ? "link" : "embed"}="${relId}"/></p:blipFill></p:pic>`;
      })
      .join("");
    put(
      `ppt/slides/slide${n}.xml`,
      `<?xml version="1.0"?><p:sld ${NS}><p:cSld><p:spTree>${xml}</p:spTree></p:cSld></p:sld>`,
    );
    if (slide.notes !== undefined) {
      rels.push(
        `<Relationship Id="rIdN" Type="${REL}/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/>`,
      );
      put(
        `ppt/notesSlides/notesSlide${n}.xml`,
        `<?xml version="1.0"?><p:notes ${NS}><p:cSld><p:spTree>${sp(2, '<p:ph type="sldImg"/>', "")}${sp(3, '<p:ph type="body" idx="1"/>', para(slide.notes))}${sp(4, '<p:ph type="sldNum"/>', para("7"))}</p:spTree></p:cSld></p:notes>`,
      );
    }
    if (rels.length) {
      put(
        `ppt/slides/_rels/slide${n}.xml.rels`,
        `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join("")}</Relationships>`,
      );
    }
  }
  return zipSync(files);
}
