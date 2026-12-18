import { z } from "zod";

export const DIMENSIONS = ["accuracy", "coverage", "clarity", "visual"] as const;
export const Dimension = z.enum(DIMENSIONS);
export type Dimension = z.infer<typeof Dimension>;

/** A score of 0-100 and the numbers behind it, so a report can say why. */
export interface Scored {
  score: number;
  detail: string;
}

export const Scores = z.object(
  Object.fromEntries(
    DIMENSIONS.map((d) => [d, z.object({ score: z.number().min(0).max(100), detail: z.string() })]),
  ) as Record<Dimension, z.ZodObject<{ score: z.ZodNumber; detail: z.ZodString }>>,
);

/**
 * The four dimensions of wiki quality, each scored 0-100, and their weights (summing to 1).
 * The deterministic scorers compute every score; the optional LLM judge rates the same four
 * dimensions 1-5 beside them and never changes them.
 */
export const RUBRIC: Readonly<Record<Dimension, { weight: number; definition: string }>> = {
  accuracy: {
    weight: 0.35,
    definition:
      "Share of the wiki's code citations that resolve against the source: the file exists, the lines are in range, and the stored content hash equals the hash of the cited lines. No code citations scores 0.",
  },
  coverage: {
    weight: 0.25,
    definition:
      "Share of the repository's ground-truth features (written by hand from the README, never shown to the generator) that some page covers: a page covers one when at least two of its keywords appear in the page's title, aliases or claim text.",
  },
  clarity: {
    weight: 0.2,
    definition:
      "A readability proxy, the mean over pages of three equal parts: a lead of at most 60 words (full credit; 0.5 above that; 0 with none), a mean sentence length of 8-28 words (full credit; losing 0.1 per word outside the band), and the share of sections of at most 200 words (no wall of text).",
  },
  visual: {
    weight: 0.2,
    definition:
      "Web apps: min(1, features with a captioned screenshot / 3); a web app whose capture is not-runnable with a reason is scored on diagrams instead, capped at 50. Other repositories: share of pages with a diagram.",
  },
};

export type DimensionScores = Record<Dimension, Scored>;

/** The weighted mean of the four scores, 0-100, to two decimals. */
export function weightedOverall(scores: Readonly<Record<Dimension, { score: number }>>): number {
  const total = DIMENSIONS.reduce((sum, d) => sum + RUBRIC[d].weight * scores[d].score, 0);
  return round2(total);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
