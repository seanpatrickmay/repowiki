import { type CodeCitation, contentHash, type Revision, type WikiExport } from "@repowiki/core";
import type { QualityRepo } from "./eval-set.ts";
import { type DimensionScores, round2, type Scored } from "./rubric.ts";

export const LEAD_MAX_WORDS = 60;
export const SENTENCE_BAND = { min: 8, max: 28 } as const;
export const SECTION_MAX_WORDS = 200;
export const COVERAGE_MIN_KEYWORDS = 2;
export const SCREENSHOTS_FOR_FULL_SCORE = 3;
export const NOT_RUNNABLE_CAP = 50;

const pct = (share: number) => round2(share * 100);

/** A claim's text as a reader sees it: link tokens become their labels, emphasis marks go. */
export function plainText(markdown: string): string {
  return markdown
    .replace(/\[\[(?:wp:)?([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, label?: string) =>
      (label ?? target).replace(/-/g, " "),
    )
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const wordCount = (text: string) => text.split(/\s+/).filter((w) => w !== "").length;

function codeCitations(wiki: WikiExport): CodeCitation[] {
  return wiki.pages
    .flatMap((p) => p.sections.flatMap((s) => s.claims.flatMap((c) => c.citations)))
    .flatMap((c) => (c.kind === "code" ? [c] : []));
}

/** Lines of a source text, 1-based inclusive; a final newline does not make a line. */
function linesOf(text: string): string[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/** Why a code citation does not resolve, or null when it does. */
export function citationProblem(
  c: CodeCitation,
  sources: ReadonlyMap<string, string>,
): string | null {
  const text = sources.get(c.path);
  if (text === undefined) return `${c.path} does not exist`;
  const lines = linesOf(text);
  if (c.endLine > lines.length)
    return `${c.path}:${c.startLine}-${c.endLine} is past line ${lines.length}`;
  const cited = lines.slice(c.startLine - 1, c.endLine).join("\n");
  return contentHash(cited) === c.contentHash
    ? null
    : `${c.path}:${c.startLine}-${c.endLine} changed`;
}

/** Accuracy: resolving code citations / all code citations, as a percentage. */
export function scoreAccuracy(wiki: WikiExport, sources: ReadonlyMap<string, string>): Scored {
  const citations = codeCitations(wiki);
  if (citations.length === 0) return { score: 0, detail: "the pages carry no code citations" };
  const problems = citations.flatMap((c) => citationProblem(c, sources) ?? []);
  const ok = citations.length - problems.length;
  const shown = problems.slice(0, 3).join("; ");
  return {
    score: pct(ok / citations.length),
    detail: `${ok} of ${citations.length} code citations resolve${shown === "" ? "" : `; first problems: ${shown}`}`,
  };
}

const normalize = (text: string) => text.toLowerCase().replace(/[-_]/g, " ");

/** True when `keyword` appears as a whole word (or phrase, with an optional plural s). */
export function hasKeyword(haystack: string, keyword: string): boolean {
  const escaped = normalize(keyword).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${escaped}(?:s|es)?(?![a-z0-9])`).test(haystack);
}

function pageText(wiki: WikiExport, page: Revision): string {
  const feature = wiki.manifest.features.find((f) => f.id === page.featureId);
  const claims = page.sections.flatMap((s) => s.claims.map((c) => plainText(c.text)));
  return normalize([feature?.title ?? "", ...(feature?.aliases ?? []), ...claims].join("\n"));
}

/**
 * Coverage: a ground-truth feature is covered when some page contains at least
 * COVERAGE_MIN_KEYWORDS of its distinct keywords (whole words, case-insensitive, optional plural
 * s) in its title, aliases and claim text. The score is covered / all features, as a percentage.
 */
export function scoreCoverage(wiki: WikiExport, entry: QualityRepo): Scored {
  const texts = wiki.pages.map((page) => ({ id: page.featureId, text: pageText(wiki, page) }));
  const covered: string[] = [];
  const missing: string[] = [];
  for (const truth of entry.groundTruth) {
    const hit = texts.find(
      ({ text }) =>
        truth.keywords.filter((k) => hasKeyword(text, k)).length >=
        Math.min(COVERAGE_MIN_KEYWORDS, truth.keywords.length),
    );
    if (hit === undefined) missing.push(truth.id);
    else covered.push(`${truth.id} (${hit.id})`);
  }
  const total = entry.groundTruth.length;
  return {
    score: pct(covered.length / total),
    detail: `${covered.length} of ${total} ground-truth features covered${missing.length === 0 ? "" : `; missing: ${missing.join(", ")}`}`,
  };
}

function pageClarity(page: Revision): { lead: number; sentence: number; sections: number } {
  const lead = page.sections.find((s) => s.key === "lead");
  const leadWords =
    lead === undefined ? null : wordCount(lead.claims.map((c) => plainText(c.text)).join(" "));
  const leadScore =
    leadWords === null || leadWords === 0 ? 0 : leadWords <= LEAD_MAX_WORDS ? 1 : 0.5;

  const sentences = page.sections
    .flatMap((s) => s.claims.map((c) => plainText(c.text)))
    .flatMap((t) => t.split(/(?<=[.!?])\s+/))
    .map(wordCount)
    .filter((n) => n > 0);
  const mean = sentences.length === 0 ? 0 : sentences.reduce((a, b) => a + b, 0) / sentences.length;
  const away = Math.max(SENTENCE_BAND.min - mean, mean - SENTENCE_BAND.max, 0);
  const sentenceScore = sentences.length === 0 ? 0 : Math.max(0, 1 - away / 10);

  const short = page.sections.filter(
    (s) => wordCount(s.claims.map((c) => plainText(c.text)).join(" ")) <= SECTION_MAX_WORDS,
  ).length;
  return { lead: leadScore, sentence: sentenceScore, sections: short / page.sections.length };
}

/** Clarity: the mean over pages of the lead, sentence-length and section-size parts (see RUBRIC). */
export function scoreClarity(wiki: WikiExport): Scored {
  if (wiki.pages.length === 0) return { score: 0, detail: "the wiki has no pages" };
  const parts = wiki.pages.map(pageClarity);
  const mean = (pick: (p: (typeof parts)[number]) => number) =>
    parts.reduce((sum, p) => sum + pick(p), 0) / parts.length;
  const [lead, sentence, sections] = [
    mean((p) => p.lead),
    mean((p) => p.sentence),
    mean((p) => p.sections),
  ];
  return {
    score: pct((lead + sentence + sections) / 3),
    detail: `over ${parts.length} pages: lead ${pct(lead)}, sentence length ${pct(sentence)}, section size ${pct(sections)} (mean of the three)`,
  };
}

function diagramShare(wiki: WikiExport): { share: number; text: string } {
  const withDiagram = wiki.pages.filter((p) => p.diagram !== null).length;
  const share = wiki.pages.length === 0 ? 0 : withDiagram / wiki.pages.length;
  return { share, text: `${withDiagram} of ${wiki.pages.length} pages have a diagram` };
}

/** Visual usefulness: screenshots for a web app, diagrams otherwise (see RUBRIC). */
export function scoreVisual(wiki: WikiExport, entry: QualityRepo): Scored {
  if (entry.kind !== "web-app") {
    const { share, text } = diagramShare(wiki);
    return { score: pct(share), detail: text };
  }
  const shots = wiki.screenshots;
  if (shots?.report.status === "not-runnable") {
    const { share, text } = diagramShare(wiki);
    return {
      score: Math.min(NOT_RUNNABLE_CAP, pct(share)),
      detail: `not runnable (${shots.report.reason}); scored on diagrams, capped at ${NOT_RUNNABLE_CAP}: ${text}`,
    };
  }
  const paged = new Set(wiki.pages.map((p) => p.featureId));
  const features = Object.entries(shots?.byFeature ?? {}).filter(
    ([id, list]) => paged.has(id) && list.some((s) => s.caption.trim() !== ""),
  );
  return {
    score: pct(Math.min(1, features.length / SCREENSHOTS_FOR_FULL_SCORE)),
    detail: `${features.length} features have a captioned screenshot (${SCREENSHOTS_FOR_FULL_SCORE} earn full score)${shots === null ? "; no capture was attempted" : ""}`,
  };
}

export function scoreWiki(
  wiki: WikiExport,
  sources: ReadonlyMap<string, string>,
  entry: QualityRepo,
): DimensionScores {
  return {
    accuracy: scoreAccuracy(wiki, sources),
    coverage: scoreCoverage(wiki, entry),
    clarity: scoreClarity(wiki),
    visual: scoreVisual(wiki, entry),
  };
}
