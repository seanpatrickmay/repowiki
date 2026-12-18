import {
  type PdfSpan,
  type ProposedLink,
  RESUME_LIMITS,
  type ResumeLinkStyle,
} from "@repowiki/hosted";
import { PDFDocument, PDFString, rgb } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

export interface PdfWordRun {
  text: string;
  startIndex: number;
  endIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PdfLineSpan extends PdfSpan {
  runs: PdfWordRun[];
}

export interface PdfPageInfo {
  page: number;
  width: number;
  height: number;
}

export interface PdfParseResult {
  pages: PdfPageInfo[];
  spans: PdfLineSpan[];
}

export interface PdfAppliedAnnotation {
  linkId: string;
  page: number;
  matchedText: string;
  targetUrl: string;
  rect: [number, number, number, number];
}

export interface PdfPatchResult {
  bytes: Uint8Array;
  appliedCount: number;
  annotations: PdfAppliedAnnotation[];
}

interface RawItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

function isTextItem(
  item: unknown,
): item is { str: string; width: number; height: number; transform: number[] } {
  return (
    typeof item === "object" &&
    item !== null &&
    "str" in item &&
    typeof (item as { str: unknown }).str === "string" &&
    "transform" in item &&
    Array.isArray((item as { transform: unknown }).transform)
  );
}

/**
 * Extract line-level text spans with exact per-run PDF point-space bounding boxes using pdfjs-dist
 * (AC-2.1). Preserves exact coordinates so substrings map to tight clickable link rects.
 */
export async function parsePdfSpans(pdfBytes: Uint8Array): Promise<PdfParseResult> {
  const loadingTask = getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: true,
    verbosity: 0,
  });

  try {
    const pdf = await loadingTask.promise;
    if (pdf.numPages > RESUME_LIMITS.maxPages) {
      throw new Error(
        `PDF has ${pdf.numPages} pages; maximum supported is ${RESUME_LIMITS.maxPages}.`,
      );
    }

    const pages: PdfPageInfo[] = [];
    const spans: PdfLineSpan[] = [];
    let spanCounter = 0;

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 1 });
      pages.push({ page: pageNum, width: viewport.width, height: viewport.height });

      const content = await page.getTextContent();
      const rawItems: RawItem[] = [];
      for (const item of content.items) {
        if (!isTextItem(item) || item.str.length === 0) continue;
        const transform = item.transform;
        const x = transform[4] ?? 0;
        const y = transform[5] ?? 0;
        const scaleY = Math.hypot(transform[2] ?? 0, transform[3] ?? 0);
        const height = item.height > 0 ? item.height : scaleY > 0 ? scaleY : 10;
        const width = item.width >= 0 ? item.width : 0;
        rawItems.push({ str: item.str, x, y, width, height });
      }

      // Group items on the same baseline (sorted top-to-bottom, then left-to-right).
      rawItems.sort((a, b) => {
        const tol = Math.max(Math.min(a.height, b.height) * 0.45, 2);
        if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
        return a.x - b.x;
      });

      const lines: RawItem[][] = [];
      for (const item of rawItems) {
        const current = lines.at(-1);
        const anchor = current?.[0];
        if (
          current !== undefined &&
          anchor !== undefined &&
          Math.abs(item.y - anchor.y) <= Math.max(Math.min(item.height, anchor.height) * 0.45, 2)
        ) {
          current.push(item);
        } else {
          lines.push([item]);
        }
      }

      for (const line of lines) {
        line.sort((a, b) => a.x - b.x);
        const runs: PdfWordRun[] = [];
        let lineText = "";

        for (const item of line) {
          const prev = runs.at(-1);
          if (prev !== undefined) {
            const gap = item.x - (prev.x + prev.width);
            const spaceThreshold = Math.max(item.height * 0.16, 1.5);
            if (gap > spaceThreshold && !lineText.endsWith(" ") && !item.str.startsWith(" ")) {
              lineText += " ";
            }
          }
          const startIndex = lineText.length;
          lineText += item.str;
          const endIndex = lineText.length;
          runs.push({
            text: item.str,
            startIndex,
            endIndex,
            x: item.x,
            y: item.y,
            width: item.width,
            height: item.height,
          });
        }

        const trimmed = lineText.trim();
        if (trimmed.length < 2 || !/[A-Za-z0-9]/.test(trimmed)) continue;

        const leadTrim = lineText.length - lineText.trimStart().length;
        const shiftedRuns = runs
          .map((r) => ({
            ...r,
            startIndex: Math.max(0, r.startIndex - leadTrim),
            endIndex: Math.max(0, r.endIndex - leadTrim),
          }))
          .filter((r) => r.endIndex > r.startIndex);

        const minX = Math.min(...shiftedRuns.map((r) => r.x));
        const maxX = Math.max(...shiftedRuns.map((r) => r.x + r.width));
        const minY = Math.min(...shiftedRuns.map((r) => r.y));
        const maxH = Math.max(...shiftedRuns.map((r) => r.height));

        spans.push({
          id: `pdf-p${pageNum}-${++spanCounter}`,
          kind: "pdf",
          page: pageNum,
          x: round2(minX),
          y: round2(minY),
          width: round2(Math.max(0, maxX - minX)),
          height: round2(maxH),
          text: trimmed,
          runs: shiftedRuns,
        });
      }
    }

    return { pages, spans };
  } finally {
    await loadingTask.destroy();
  }
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Compute the tight PDF point-space rectangle `[x0, y0, x1, y1]` for a verbatim substring inside
 * a `PdfLineSpan`. Interpolates proportionally inside individual runs for exact click targets.
 */
export function substringRect(
  span: PdfLineSpan,
  matchStart: number,
  matchEnd: number,
): [number, number, number, number] {
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const run of span.runs) {
    const overlapStart = Math.max(run.startIndex, matchStart);
    const overlapEnd = Math.min(run.endIndex, matchEnd);
    if (overlapEnd <= overlapStart) continue;

    const runLen = Math.max(1, run.endIndex - run.startIndex);
    const fracStart = (overlapStart - run.startIndex) / runLen;
    const fracEnd = (overlapEnd - run.startIndex) / runLen;
    const x0 = run.x + fracStart * run.width;
    const x1 = run.x + fracEnd * run.width;
    const y0 = run.y - run.height * 0.18;
    const y1 = run.y + run.height * 1.02;

    if (x0 < minX) minX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 > maxY) maxY = y1;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
    const totalLen = Math.max(1, span.text.length);
    const x0 = span.x + (matchStart / totalLen) * span.width;
    const x1 = span.x + (matchEnd / totalLen) * span.width;
    return [
      round2(x0),
      round2(span.y - span.height * 0.18),
      round2(x1),
      round2(span.y + span.height * 1.02),
    ];
  }

  return [round2(minX), round2(minY), round2(maxX), round2(maxY)];
}

/**
 * Zero-reflow PDF overlay (AC-2.1..AC-2.3): appends native `/Subtype /Link` URI annotations
 * onto existing pages using `pdf-lib` without touching text, fonts, margins, or metadata.
 */
export async function applyPdfLinks(
  pdfBytes: Uint8Array,
  spans: readonly PdfLineSpan[],
  links: readonly ProposedLink[],
  options: { linkStyle?: ResumeLinkStyle } = {},
): Promise<PdfPatchResult> {
  const pdfDoc = await PDFDocument.load(pdfBytes, { updateMetadata: false });
  const pages = pdfDoc.getPages();
  const bySpan = new Map(spans.map((s) => [s.id, s]));
  const linkStyle = options.linkStyle ?? "none";

  const annotations: PdfAppliedAnnotation[] = [];

  for (const link of links) {
    if (!link.enabled) continue;
    const span = bySpan.get(link.spanId);
    if (span === undefined) continue;
    const page = pages[span.page - 1];
    if (page === undefined) continue;

    const matchStart = span.text.indexOf(link.matchedText);
    if (matchStart === -1) continue;
    const matchEnd = matchStart + link.matchedText.length;

    const rect = substringRect(span, matchStart, matchEnd);
    const annot = pdfDoc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: rect,
      Border: [0, 0, 0],
      A: {
        Type: "Action",
        S: "URI",
        URI: PDFString.of(link.targetUrl),
      },
    });
    page.node.addAnnot(pdfDoc.context.register(annot));

    if (linkStyle === "underline") {
      page.drawLine({
        start: { x: rect[0], y: rect[1] + 0.5 },
        end: { x: rect[2], y: rect[1] + 0.5 },
        thickness: 0.65,
        dashArray: [2, 1.5],
        color: rgb(0.18, 0.37, 0.75),
        opacity: 0.7,
      });
    }

    annotations.push({
      linkId: link.id,
      page: span.page,
      matchedText: link.matchedText,
      targetUrl: link.targetUrl,
      rect,
    });
  }

  const outBytes = await pdfDoc.save();
  return {
    bytes: outBytes,
    appliedCount: annotations.length,
    annotations,
  };
}
