import type { Provider } from "@repowiki/llm";
import { describe, expect, it } from "vitest";
import { deterministicMatchSpans, matchResumeSpans } from "./match.ts";
import { parsePdfSpans } from "./pdf.ts";
import { JORDAN_SAMPLE_TEX, jordanSampleCatalog, jordanSamplePdf } from "./sample.ts";
import { parseTexSpans } from "./tex.ts";

const ORIGIN = "https://repowiki.app";

describe("Resume AI Matcher (US-3)", () => {
  it("matches Jordan Avery's sample LaTeX resume to profile, project roots, and deep feature URLs deterministically", () => {
    const catalog = jordanSampleCatalog(ORIGIN);
    const parsed = parseTexSpans(JORDAN_SAMPLE_TEX);
    const plan = deterministicMatchSpans({
      format: "tex",
      spans: parsed.spans,
      catalog,
      needsHyperref: !parsed.hasHyperref,
    });

    expect(plan.needsHyperref).toBe(true);
    const urls = plan.links.map((l) => l.targetUrl);
    expect(urls).toContain(`${ORIGIN}/example`);
    expect(urls).toContain(`${ORIGIN}/example/alphasettler/`);
    expect(urls).toContain(`${ORIGIN}/example/alphasettler/wiki/mcts-search/`);
    expect(urls).toContain(`${ORIGIN}/example/alphasettler/wiki/policy-network/`);
    expect(urls).toContain(`${ORIGIN}/example/lecteuraide/`);
    expect(urls).toContain(`${ORIGIN}/example/lecteuraide/wiki/spaced-repetition/`);
    expect(urls).toContain(`${ORIGIN}/example/life-dashboard/`);
    expect(urls).toContain(`${ORIGIN}/example/life-dashboard/wiki/calendar-sync/`);

    // Every matchedText must appear verbatim in its span
    const byId = new Map(parsed.spans.map((s) => [s.id, s]));
    for (const link of plan.links) {
      expect(byId.get(link.spanId)?.text).toContain(link.matchedText);
    }
  });

  it("matches Jordan Avery's sample PDF resume to projects and deep features", async () => {
    const catalog = jordanSampleCatalog(ORIGIN);
    const pdfBytes = await jordanSamplePdf();
    const parsed = await parsePdfSpans(pdfBytes);
    const plan = deterministicMatchSpans({
      format: "pdf",
      spans: parsed.spans,
      catalog,
    });

    expect(plan.links.length).toBeGreaterThanOrEqual(6);
    expect(plan.links.some((l) => l.targetUrl.endsWith("/alphasettler/wiki/mcts-search/"))).toBe(
      true,
    );
    expect(
      plan.links.some((l) => l.targetUrl.endsWith("/lecteuraide/wiki/spaced-repetition/")),
    ).toBe(true);
  });

  it("routes through the @repowiki/llm Provider and enforces verbatim + catalog guardrails (AC-3.3)", async () => {
    const catalog = jordanSampleCatalog(ORIGIN);
    const parsed = parseTexSpans(JORDAN_SAMPLE_TEX);
    const alphaSpan = parsed.spans.find((s) => s.text === "AlphaSettler");
    const mctsSpan = parsed.spans.find((s) => s.text.includes("parallel MCTS search"));
    expect(alphaSpan).toBeDefined();
    expect(mctsSpan).toBeDefined();

    const cannedOutput = {
      matches: [
        {
          spanId: alphaSpan?.id ?? "",
          matchedText: "AlphaSettler",
          targetUrl: `${ORIGIN}/example/alphasettler/`,
          confidence: "high",
          reason: "Exact project heading",
        },
        {
          spanId: mctsSpan?.id ?? "",
          matchedText: "parallel MCTS search",
          targetUrl: `${ORIGIN}/example/alphasettler/wiki/mcts-search/`,
          confidence: "high",
          reason: "Matches MCTS feature wiki",
        },
        {
          // Hallucinated external URL — must be stripped by guardrail
          spanId: mctsSpan?.id ?? "",
          matchedText: "virtual loss",
          targetUrl: "https://evil.example.com/steal",
          confidence: "high",
          reason: "Bad URL",
        },
        {
          // Rewritten text not verbatim in resume — must be stripped by guardrail
          spanId: mctsSpan?.id ?? "",
          matchedText: "rewritten parallel search text",
          targetUrl: `${ORIGIN}/example/alphasettler/wiki/mcts-search/`,
          confidence: "high",
          reason: "Not verbatim",
        },
      ],
    };

    const provider: Provider = {
      async generate(req) {
        return {
          output: req.schema.parse(cannedOutput),
          usage: { in: 100, out: 50, cacheRead: 0, cacheWrite: 0 },
          model: "claude-haiku-5-5",
        };
      },
    };

    const plan = await matchResumeSpans({
      format: "tex",
      spans: parsed.spans,
      catalog,
      provider,
    });

    expect(plan.links).toHaveLength(2);
    expect(plan.links.map((l) => l.matchedText)).toEqual(["AlphaSettler", "parallel MCTS search"]);
    expect(plan.links[1]?.targetKind).toBe("feature");
    expect(plan.links[1]?.targetTitle).toBe("AlphaSettler · Parallel MCTS Search");
  });
});
