import type { ProposedLink } from "@repowiki/hosted";
import { PDFDocument, PDFString, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { describe, expect, it } from "vitest";
import { applyPdfLinks, parsePdfSpans } from "./pdf.ts";

async function makeSampleResumePdf(withExistingLink = false): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("Jordan Avery Resume");
  doc.setAuthor("Jordan Avery");
  const page = doc.addPage([612, 792]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);

  page.drawText("Jordan Avery", { x: 72, y: 740, size: 16, font: bold });
  page.drawText("AlphaSettler | Rust, Python", { x: 72, y: 700, size: 11, font: bold });
  page.drawText("Built parallel MCTS engine achieving 1.8x rollout speedup.", {
    x: 84,
    y: 682,
    size: 10,
    font: regular,
  });

  if (withExistingLink) {
    const existing = doc.context.obj({
      Type: "Annot",
      Subtype: "Link",
      Rect: [400, 738, 520, 752],
      Border: [0, 0, 0],
      A: { Type: "Action", S: "URI", URI: PDFString.of("https://github.com/jordan") },
    });
    page.node.addAnnot(doc.context.register(existing));
  }

  return doc.save();
}

async function readBackPdf(bytes: Uint8Array): Promise<{
  text: string;
  links: { url: string; rect: number[] }[];
}> {
  const task = getDocument({ data: new Uint8Array(bytes), verbosity: 0 });
  try {
    const pdf = await task.promise;
    const p1 = await pdf.getPage(1);
    const content = await p1.getTextContent();
    const text = content.items.map((item) => ("str" in item ? item.str : "")).join("\n");
    const annots = await p1.getAnnotations();
    const links = annots
      .filter((a) => a.subtype === "Link" && typeof a.url === "string")
      .map((a) => ({ url: String(a.url), rect: a.rect as number[] }));
    return { text, links };
  } finally {
    await task.destroy();
  }
}

describe("PDF Auto-Linker (US-2)", () => {
  it("extracts exact line spans and appends native /Subtype /Link annotations without altering text or metadata (AC-2.1, AC-2.2)", async () => {
    const original = await makeSampleResumePdf(true);
    const before = await readBackPdf(original);
    const parsed = await parsePdfSpans(original);

    expect(parsed.pages).toEqual([{ page: 1, width: 612, height: 792 }]);
    const projectSpan = parsed.spans.find((s) => s.text.includes("AlphaSettler"));
    const bulletSpan = parsed.spans.find((s) => s.text.includes("parallel MCTS engine"));
    expect(projectSpan).toBeDefined();
    expect(bulletSpan).toBeDefined();

    const proposed: ProposedLink[] = [
      {
        id: "l1",
        spanId: projectSpan?.id ?? "",
        matchedText: "AlphaSettler",
        targetUrl: "https://repowiki.app/jordan/alphasettler/",
        targetKind: "project",
        targetTitle: "AlphaSettler",
        targetSummary: "Catan AI",
        confidence: "high",
        reason: "Project title",
        enabled: true,
      },
      {
        id: "l2",
        spanId: bulletSpan?.id ?? "",
        matchedText: "parallel MCTS engine",
        targetUrl: "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
        targetKind: "feature",
        targetTitle: "AlphaSettler · Parallel MCTS Search",
        targetSummary: "Tree search",
        confidence: "high",
        reason: "Feature match",
        enabled: true,
      },
      {
        id: "l3",
        spanId: projectSpan?.id ?? "",
        matchedText: "Rust",
        targetUrl: "https://repowiki.app/jordan",
        targetKind: "profile",
        targetTitle: "Jordan Avery",
        targetSummary: "Profile",
        confidence: "medium",
        reason: "Disabled by user",
        enabled: false,
      },
    ];

    const patched = await applyPdfLinks(original, parsed.spans, proposed, { linkStyle: "none" });
    expect(patched.appliedCount).toBe(2);

    const after = await readBackPdf(patched.bytes);
    // 100% ATS text preservation
    expect(after.text).toBe(before.text);
    // Preserves existing GitHub link + adds both new RepoWiki links
    expect(after.links.map((l) => l.url)).toEqual([
      "https://github.com/jordan",
      "https://repowiki.app/jordan/alphasettler/",
      "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
    ]);
    // Bounding box of "AlphaSettler" starts at x ~ 72 and ends well before the full line width
    const alphaRect = after.links[1]?.rect ?? [];
    expect(alphaRect[0]).toBeGreaterThanOrEqual(71);
    expect(alphaRect[0]).toBeLessThanOrEqual(73);
    expect(alphaRect[2]).toBeGreaterThan(120);
    expect(alphaRect[2]).toBeLessThan(180);

    // Metadata preserved
    const loaded = await PDFDocument.load(patched.bytes);
    expect(loaded.getTitle()).toBe("Jordan Avery Resume");
    expect(loaded.getAuthor()).toBe("Jordan Avery");
  });

  it("supports optional subtle underline link style while keeping vector text intact (AC-2.3)", async () => {
    const original = await makeSampleResumePdf(false);
    const parsed = await parsePdfSpans(original);
    const projectSpan = parsed.spans.find((s) => s.text.includes("AlphaSettler"));
    const patched = await applyPdfLinks(
      original,
      parsed.spans,
      [
        {
          id: "l1",
          spanId: projectSpan?.id ?? "",
          matchedText: "AlphaSettler",
          targetUrl: "https://repowiki.app/jordan/alphasettler/",
          targetKind: "project",
          targetTitle: "AlphaSettler",
          targetSummary: "Catan AI",
          confidence: "high",
          reason: "Project match",
          enabled: true,
        },
      ],
      { linkStyle: "underline" },
    );

    expect(patched.appliedCount).toBe(1);
    const after = await readBackPdf(patched.bytes);
    expect(after.text).toContain("AlphaSettler | Rust, Python");
    expect(after.links.map((l) => l.url)).toEqual(["https://repowiki.app/jordan/alphasettler/"]);
  });
});
