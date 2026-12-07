/**
 * Pure TypeScript PDF 1.4 generator for Interactive Demo Mode.
 * Produces real multi-page vector PDFs rendered natively by PDF.js with zero extra dependencies.
 */

export interface DemoPdfPageSpec {
  heading: string;
  subtitle: string;
  badge: string;
  accentRgb: [number, number, number];
  lines: string[];
  rotation?: 0 | 90 | 180 | 270;
}

const DEMO_PDF_SPECS = new WeakMap<Blob, DemoPdfPageSpec[]>();

export function getDemoPdfSpec(blob: Blob): DemoPdfPageSpec[] | undefined {
  return DEMO_PDF_SPECS.get(blob);
}

export function buildDemoPdfBlob(pages: DemoPdfPageSpec[]): Blob {
  const safePages = pages.length > 0 ? pages : [defaultFallbackPage()];
  const objects: string[] = [];

  // 1: Catalog, 2: Pages, 3: Helvetica regular, 4: Helvetica-Bold
  const pageObjIds: number[] = [];
  let nextId = 5;
  const pageEntries: Array<{ pageId: number; contentId: number; spec: DemoPdfPageSpec }> = [];
  for (const spec of safePages) {
    const pageId = nextId++;
    const contentId = nextId++;
    pageObjIds.push(pageId);
    pageEntries.push({ pageId, contentId, spec });
  }

  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageObjIds.length} >>\nendobj\n`
  );
  objects.push("3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
  objects.push("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n");

  const total = pageEntries.length;
  pageEntries.forEach(({ pageId, contentId, spec }, idx) => {
    const rot = spec.rotation ? ` /Rotate ${spec.rotation}` : "";
    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842]${rot} /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );
    const stream = renderPageContentStream(spec, idx + 1, total);
    const streamBytes = new TextEncoder().encode(stream).length;
    objects.push(`${contentId} 0 obj\n<< /Length ${streamBytes} >>\nstream\n${stream}endstream\nendobj\n`);
  });

  const encoder = new TextEncoder();
  const header = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const chunks: Uint8Array[] = [encoder.encode(header)];
  let offset = chunks[0].length;
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(offset);
    const encoded = encoder.encode(obj);
    chunks.push(encoded);
    offset += encoded.length;
  }

  const xrefStart = offset;
  const xrefLines = [`xref\n0 ${offsets.length}\n`, "0000000000 65535 f \n"];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefLines.push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  const trailer =
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(encoder.encode(xrefLines.join("") + trailer));

  const blob = new Blob(chunks as BlobPart[], { type: "application/pdf" });
  DEMO_PDF_SPECS.set(blob, safePages.map((p) => ({ ...p, lines: [...p.lines] })));
  return blob;
}

export function reorganizeDemoPdfBlob(
  sourceBlob: Blob,
  ops: Array<{ page_index: number; rotation: 0 | 90 | 180 | 270 }>
): Blob {
  const existing = DEMO_PDF_SPECS.get(sourceBlob);
  if (!existing || existing.length === 0) {
    const fallbackPages: DemoPdfPageSpec[] = ops.map((op, i) => ({
      heading: `Reorganized Page ${i + 1}`,
      subtitle: `From source page ${op.page_index + 1}`,
      badge: op.rotation ? `Rotated ${op.rotation} deg` : "Reordered",
      accentRgb: [0.09, 0.45, 0.8],
      lines: [
        "Generated in Interactive Browser Demo Mode.",
        "On a live server, pypdf preserves original embedded images and vector layers.",
      ],
      rotation: op.rotation,
    }));
    return buildDemoPdfBlob(fallbackPages);
  }
  const nextPages: DemoPdfPageSpec[] = ops
    .filter((op) => op.page_index >= 0 && op.page_index < existing.length)
    .map((op) => {
      const src = existing[op.page_index];
      const nextRot = ((((src.rotation ?? 0) + op.rotation) % 360) as 0 | 90 | 180 | 270);
      return { ...src, rotation: nextRot };
    });
  return buildDemoPdfBlob(nextPages.length > 0 ? nextPages : existing);
}

function renderPageContentStream(spec: DemoPdfPageSpec, pageNum: number, totalPages: number): string {
  const [r, g, b] = spec.accentRgb;
  const cmds: string[] = [];

  // Crisp page background & border
  cmds.push("0.985 0.99 1.0 rg 0 0 595 842 re f");
  cmds.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 0 742 595 100 re f`);
  cmds.push("0.88 0.91 0.95 RG 1 w 36 46 523 676 re S");

  // Header text
  cmds.push("1 1 1 rg");
  cmds.push(`BT /F2 20 Tf 42 800 Td (${pdfEscape(spec.heading)}) Tj ET`);
  cmds.push("0.86 0.93 1.0 rg");
  cmds.push(`BT /F1 11 Tf 42 776 Td (${pdfEscape(spec.subtitle)}) Tj ET`);

  // Top-right badge pill
  cmds.push("0.08 0.12 0.20 rg 415 788 144 26 re f");
  cmds.push("1 1 1 rg");
  cmds.push(`BT /F2 10 Tf 427 797 Td (${pdfEscape(spec.badge)}) Tj ET`);

  // Section divider
  cmds.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg 48 690 499 2 re f`);

  // Body lines
  let y = 656;
  spec.lines.forEach((line, idx) => {
    if (y < 95) return;
    if (line.startsWith("## ")) {
      cmds.push("0.10 0.16 0.28 rg");
      cmds.push(`BT /F2 13 Tf 52 ${y} Td (${pdfEscape(line.slice(3))}) Tj ET`);
      y -= 24;
    } else if (line.startsWith("---")) {
      cmds.push("0.84 0.88 0.93 RG 0.7 w 52 " + (y + 6) + " m 543 " + (y + 6) + " l S");
      y -= 18;
    } else if (line === "") {
      y -= 12;
    } else {
      if (idx % 2 === 1 && line.includes("|")) {
        cmds.push("0.94 0.96 0.99 rg 48 " + (y - 5) + " 499 20 re f");
      }
      cmds.push("0.18 0.23 0.31 rg");
      cmds.push(`BT /F1 11 Tf 52 ${y} Td (${pdfEscape(line)}) Tj ET`);
      y -= 20;
    }
  });

  // Footer
  cmds.push("0.45 0.52 0.62 rg");
  cmds.push(
    `BT /F1 9 Tf 42 26 Td (${pdfEscape("HP OfficeJet Pro 8020 Local Control · Interactive Static Demo · Built by IsraTech")}) Tj ET`
  );
  cmds.push(
    `BT /F2 10 Tf 490 26 Td (${pdfEscape(`Page ${pageNum} of ${totalPages}`)}) Tj ET`
  );

  return cmds.join("\n") + "\n";
}

function pdfEscape(raw: string): string {
  const ascii = raw.replace(/[^\x20-\x7E]/g, (ch) => {
    if (ch === "·") return "-";
    if (ch === "—" || ch === "–") return "-";
    if (ch === "€") return "EUR ";
    if (ch === "§") return "Sec. ";
    if (ch === "×") return "x";
    return " ";
  });
  return ascii.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function defaultFallbackPage(): DemoPdfPageSpec {
  return {
    heading: "HP OfficeJet Pro 8020 Sample Scan",
    subtitle: "Interactive Live Demo Document",
    badge: "300 PPI · PDF",
    accentRgb: [0.06, 0.48, 0.74],
    lines: ["Sample page generated locally in your browser."],
  };
}
