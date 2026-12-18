import type { ProposedLink } from "@repowiki/hosted";
import { describe, expect, it } from "vitest";
import { applyTexLinks, hasHyperref, parseTexSpans, unifiedDiff } from "./tex.ts";

const SAMPLE_TEX = `\\documentclass[letterpaper,11pt]{article}
\\usepackage{latexsym}
% \\usepackage{hyperref} (commented out, should not count)
\\newcommand{\\resumeItem}[1]{\\item\\small{#1}}
\\begin{document}
% AlphaSettler in a comment must be ignored
\\section{Projects}
\\begin{itemize}[leftmargin=0.15in]
\\textbf{AlphaSettler} $|$ \\emph{Rust, Python}
\\resumeItem{Built parallel MCTS engine achieving $O(N \\log N)$ rollout speed.}
\\resumeItem{Already linked \\href{https://example.com}{AlphaSettler} and \\url{https://github.com/jordan/alphasettler}.}
\\end{itemize}
\\begin{equation}
AlphaSettler = x + y
\\end{equation}
\\end{document}
`;

describe("LaTeX Auto-Linker (US-1)", () => {
  it("skips preamble, comments, math spans, and existing \\href/\\url commands (AC-1.1)", () => {
    const parsed = parseTexSpans(SAMPLE_TEX);
    expect(parsed.hasHyperref).toBe(false);
    const texts = parsed.spans.map((s) => s.text);

    expect(texts).toContain("AlphaSettler");
    expect(texts).toContain("Built parallel MCTS engine achieving");
    expect(texts).toContain("rollout speed.");
    // Must never expose preamble, comments, math equations, or existing \href/\url contents
    expect(texts.some((t) => t.includes("latexsym"))).toBe(false);
    expect(texts.some((t) => t.includes("comment must be ignored"))).toBe(false);
    expect(texts.some((t) => t.includes("O(N"))).toBe(false);
    expect(texts.some((t) => t.includes("x + y"))).toBe(false);
    expect(texts.some((t) => t.includes("github.com/jordan"))).toBe(false);
    expect(texts.some((t) => t.includes("leftmargin"))).toBe(false);
    // Only the unlinked AlphaSettler heading should appear as a span containing AlphaSettler
    const alphaSpans = parsed.spans.filter((s) => s.text.includes("AlphaSettler"));
    expect(alphaSpans).toHaveLength(1);
    expect(alphaSpans[0]?.line).toBe(9);
  });

  it("detects \\usepackage{hyperref} accurately including comma lists and ignores comments (AC-1.2)", () => {
    expect(hasHyperref(SAMPLE_TEX)).toBe(false);
    expect(
      hasHyperref("\\usepackage[hidelinks]{hyperref}\n\\begin{document}\nHi\n\\end{document}"),
    ).toBe(true);
    expect(
      hasHyperref("\\usepackage{xcolor, hyperref}\n\\begin{document}\nHi\n\\end{document}"),
    ).toBe(true);
  });

  it("wraps verbatim substrings in \\href, inserts \\usepackage{hyperref} if missing, and outputs a unified diff (AC-1.2, AC-1.3)", () => {
    const parsed = parseTexSpans(SAMPLE_TEX);
    const heading = parsed.spans.find((s) => s.text === "AlphaSettler");
    const bullet = parsed.spans.find((s) => s.text.includes("parallel MCTS engine"));
    expect(heading).toBeDefined();
    expect(bullet).toBeDefined();

    const links: ProposedLink[] = [
      {
        id: "l1",
        spanId: heading?.id ?? "",
        matchedText: "AlphaSettler",
        targetUrl: "https://repowiki.app/jordan/alphasettler/",
        targetKind: "project",
        targetTitle: "AlphaSettler",
        targetSummary: "Catan AI",
        confidence: "high",
        reason: "Project name",
        enabled: true,
      },
      {
        id: "l2",
        spanId: bullet?.id ?? "",
        matchedText: "parallel MCTS engine",
        targetUrl: "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
        targetKind: "feature",
        targetTitle: "AlphaSettler · MCTS Search",
        targetSummary: "Parallel search",
        confidence: "high",
        reason: "Feature match",
        enabled: true,
      },
    ];

    const result = applyTexLinks(SAMPLE_TEX, parsed.spans, links, {
      addHyperref: true,
      filename: "jordan-resume.tex",
    });

    expect(result.appliedCount).toBe(2);
    expect(result.hyperrefAdded).toBe(true);
    expect(result.patched).toContain("\\usepackage{hyperref}\n\\begin{document}");
    expect(result.patched).toContain(
      "\\textbf{\\href{https://repowiki.app/jordan/alphasettler/}{AlphaSettler}}",
    );
    expect(result.patched).toContain(
      "\\resumeItem{Built \\href{https://repowiki.app/jordan/alphasettler/wiki/mcts-search/}{parallel MCTS engine} achieving $O(N \\log N)$ rollout speed.}",
    );
    // Existing \href must remain untouched
    expect(result.patched).toContain("\\href{https://example.com}{AlphaSettler}");
    // Unified diff includes both hunks
    expect(result.diff).toContain("--- a/jordan-resume.tex");
    expect(result.diff).toContain("+++ b/jordan-resume.tex");
    expect(result.diff).toContain("+\\usepackage{hyperref}");
    expect(result.diff).toContain(
      "+\\textbf{\\href{https://repowiki.app/jordan/alphasettler/}{AlphaSettler}}",
    );
  });

  it("respects disabled links and does not add duplicate hyperref when already present", () => {
    const withHyperref = SAMPLE_TEX.replace(
      "\\usepackage{latexsym}",
      "\\usepackage{latexsym}\n\\usepackage[hidelinks]{hyperref}",
    );
    const parsed = parseTexSpans(withHyperref);
    const heading = parsed.spans.find((s) => s.text === "AlphaSettler");
    const result = applyTexLinks(withHyperref, parsed.spans, [
      {
        id: "l1",
        spanId: heading?.id ?? "",
        matchedText: "AlphaSettler",
        targetUrl: "https://repowiki.app/jordan/alphasettler/",
        targetKind: "project",
        targetTitle: "AlphaSettler",
        targetSummary: "Catan AI",
        confidence: "high",
        reason: "Project name",
        enabled: false,
      },
    ]);
    expect(result.appliedCount).toBe(0);
    expect(result.hyperrefAdded).toBe(false);
    expect(result.patched).toBe(withHyperref);
    expect(result.diff).toBe("");
  });

  it("returns empty diff for identical texts", () => {
    expect(unifiedDiff("a\nb", "a\nb")).toBe("");
  });
});
