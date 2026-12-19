/**
 * A tiny PDF writer for tests and fixtures: pages of positioned text in Helvetica or
 * Helvetica-Bold, and optionally a small picture. Original content only; no PDF library needed.
 */
export type PdfText = { x: number; y: number; text: string; bold?: boolean; size?: number };
export type PdfPage = { texts?: PdfText[]; image?: boolean };

const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);

export function buildPdf(pages: PdfPage[]): Buffer {
  const objects: string[] = [];
  const add = (body: string) => objects.push(body) && objects.length;

  // 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, 5 image; page objects follow.
  const pageIds = pages.map((_, i) => 6 + i * 2);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`,
  );
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  add(
    "<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 1 >>\nstream\n\u0000\nendstream",
  );
  for (const [i, page] of pages.entries()) {
    const ops: string[] = [];
    if (page.image) ops.push("q 100 0 0 100 50 600 cm /Im1 Do Q");
    for (const t of page.texts ?? []) {
      ops.push(
        `BT /${t.bold ? "F2" : "F1"} ${t.size ?? 12} Tf ${t.x} ${t.y} Td (${escape(t.text)}) Tj ET`,
      );
    }
    const content = ops.join("\n");
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageIds[i]! + 1} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 5 0 R >> >> >>`,
    );
    add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  }

  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [i, body] of objects.entries()) {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

/** Lines of one column, top to bottom, starting at `top`. */
export function column(
  lines: (string | { text: string; bold?: boolean })[],
  x = 72,
  top = 740,
  gap = 18,
): PdfText[] {
  return lines.map((l, i) => {
    const o = typeof l === "string" ? { text: l } : l;
    return { x, y: top - i * gap, ...o };
  });
}
