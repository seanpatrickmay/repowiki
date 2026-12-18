import { bodyClaim, codeCitation, INGEST_PY } from "@repowiki/core/test-fixtures";
import { describe, expect, it } from "vitest";
import { weightedOverall } from "./rubric.ts";
import {
  hasKeyword,
  plainText,
  scoreAccuracy,
  scoreClarity,
  scoreCoverage,
  scoreVisual,
  scoreWiki,
} from "./scorers.ts";
import { capturedWith, LIB_ENTRY, page, SOURCES, WEB_ENTRY, wikiOf } from "./test-fixtures.ts";

const withCitations = (...citations: ReturnType<typeof codeCitation>[]) =>
  wikiOf([
    page("signals", ["Signals are created from ingested chunks."], {
      sections: [
        { key: "lead", claims: [] },
        {
          key: "overview",
          claims: citations.map((c, i) => bodyClaim({ id: `c-${i}`, citations: [c] })),
        },
      ].filter((s) => s.claims.length > 0) as never,
    }),
  ]);

describe("scoreAccuracy", () => {
  it("scores resolving citations", () => {
    const r = scoreAccuracy(withCitations(codeCitation()), SOURCES);
    expect(r.score).toBe(100);
  });

  it("counts a missing file, a range past the end and a changed hash as failures", () => {
    const wiki = withCitations(
      codeCitation(),
      codeCitation({ path: "src/gone.py" }),
      codeCitation({ startLine: 20, endLine: 99 }),
      codeCitation({ contentHash: "f".repeat(64) }),
    );
    const r = scoreAccuracy(wiki, SOURCES);
    expect(r.score).toBe(25);
    expect(r.detail).toContain("1 of 4 code citations resolve");
    expect(r.detail).toContain("src/gone.py does not exist");
  });

  it("matches a checkout with CRLF endings", () => {
    const crlf = new Map([["src/signals/ingest.py", INGEST_PY.replace(/\n/g, "\r\n")]]);
    expect(scoreAccuracy(withCitations(codeCitation()), crlf).score).toBe(100);
  });

  it("scores 0, and says why, when there are no code citations", () => {
    expect(
      scoreAccuracy(wikiOf([page("signals", ["x."], { sections: [] as never })]), SOURCES),
    ).toMatchObject({ score: 0 });
  });
});

describe("coverage", () => {
  it("matches keywords as whole words, with a plural s, across hyphens and case", () => {
    expect(hasKeyword("signals feed", "signal")).toBe(true);
    expect(hasKeyword("the make auto observable call", "make-auto-observable")).toBe(true);
    expect(hasKeyword("designal", "signal")).toBe(false);
    expect(hasKeyword("signalling", "signal")).toBe(false);
  });

  it("covers a feature when a page holds two of its keywords, counting title and link labels", () => {
    const wiki = wikiOf([
      page("ingestion", ["Every chunk becomes a [[ingestion|signal]]."]),
      page("deliverables", ["Records are stored."]),
    ]);
    const r = scoreCoverage(wiki, WEB_ENTRY);
    // ingest: chunk and signal (a link label). deliver: the page title "deliverables" and "records".
    expect(r.score).toBe(50);
    expect(r.detail).toContain("2 of 4");
    expect(r.detail).toContain("missing: search, login");
  });

  it("does not combine keywords from two pages", () => {
    const wiki = wikiOf([page("a", ["The chunk arrives."]), page("b", ["A signal appears."])]);
    expect(scoreCoverage(wiki, WEB_ENTRY).score).toBe(0);
  });
});

describe("clarity", () => {
  const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

  it("gives full marks to a short lead, mid-length sentences and small sections", () => {
    const wiki = wikiOf([page("signals", [`${words(15)}.`], {})]);
    // lead "signals in brief." is 3 words, but the sentence mean over lead and body is (3+15)/2 = 9.
    expect(scoreClarity(wiki).score).toBe(100);
  });

  it("penalizes a missing lead, long sentences and a wall of text", () => {
    const wiki = wikiOf([
      page("signals", [`${words(300)}.`], {
        sections: [{ key: "overview", claims: [bodyClaim({ text: `${words(300)}.` })] }],
      }),
    ]);
    const r = scoreClarity(wiki);
    // lead 0, sentence: 300 words is 272 over the band so 0, sections: 0 of 1 short.
    expect(r.score).toBe(0);
    expect(r.detail).toContain("lead 0");
  });

  it("gives half credit to a long lead and decays sentence score by 0.1 per word outside the band", () => {
    const wiki = wikiOf([
      page("signals", [], {
        sections: [
          {
            key: "lead",
            claims: [bodyClaim({ id: "l", kind: "fact", text: `${words(70)}.`, citations: [] })],
          },
          { key: "overview", claims: [bodyClaim({ text: `${words(30)}.` })] },
        ],
      }),
    ]);
    // lead 0.5; sentences 70 and 30 words, mean 50, 22 over the band: 0; sections both short: 1.
    expect(scoreClarity(wiki).score).toBe(50);
  });

  it("strips link tokens and emphasis", () => {
    expect(plainText("**A** [[x-y|Label]] and [[wp:Flask]] `z`")).toBe("A Label and Flask z");
  });
});

describe("visual", () => {
  const pages = [page("a", ["x."]), page("b", ["x."]), page("c", ["x."]), page("d", ["x."])];

  it("web app: min(1, featuresWithCaptionedScreenshot / 3)", () => {
    expect(scoreVisual(wikiOf(pages), WEB_ENTRY).score).toBe(0);
    expect(scoreVisual(wikiOf(pages, capturedWith("a")), WEB_ENTRY).score).toBe(33.33);
    expect(scoreVisual(wikiOf(pages, capturedWith("a", "b", "c", "d")), WEB_ENTRY).score).toBe(100);
  });

  it("ignores screenshots of features without a page", () => {
    expect(scoreVisual(wikiOf(pages, capturedWith("a", "zzz")), WEB_ENTRY).score).toBe(33.33);
  });

  it("scores a not-runnable web app on diagrams, capped at 50", () => {
    const diagrammed = pages.map((p) => ({ ...p, diagram: "graph TD; A-->B" }));
    const notRunnable = {
      report: {
        status: "not-runnable" as const,
        reason: "needs a database server",
        stack: null,
        at: "2026-10-01T12:00:00Z",
      },
      byFeature: {},
    };
    const r = scoreVisual(wikiOf(diagrammed, notRunnable), WEB_ENTRY);
    expect(r.score).toBe(50);
    expect(r.detail).toContain("needs a database server");
    const half = wikiOf(
      [diagrammed[0] as never, pages[1] as never, pages[2] as never, pages[3] as never],
      notRunnable,
    );
    expect(scoreVisual(half, WEB_ENTRY).score).toBe(25);
  });

  it("other repos: share of pages with a diagram", () => {
    const wiki = wikiOf([{ ...pages[0], diagram: "graph TD; A-->B" } as never, pages[1] as never]);
    expect(scoreVisual(wiki, LIB_ENTRY).score).toBe(50);
  });
});

describe("scoreWiki", () => {
  it("returns a score and a detail for every dimension, and the weights sum to one", () => {
    const scores = scoreWiki(wikiOf([page("signals", ["Signals."])]), SOURCES, WEB_ENTRY);
    for (const d of Object.values(scores)) expect(d.detail.length).toBeGreaterThan(0);
    expect(
      weightedOverall({
        accuracy: { score: 100 },
        coverage: { score: 100 },
        clarity: { score: 100 },
        visual: { score: 100 },
      }),
    ).toBe(100);
  });
});
