import { DIMENSIONS, type Dimension, round2 } from "./rubric.ts";
import type { QualityRun, RepoResult } from "./run.ts";

/** A drop of more than this many points in a dimension is a regression. */
export const REGRESSION_POINTS = -2;

export interface RepoComparison {
  repoId: string;
  deltas: Record<Dimension, number>;
  overall: number;
  regressions: Dimension[];
}

export interface Comparison {
  baseline: string;
  candidate: string;
  repos: RepoComparison[];
  /** Per-dimension and overall mean change over the repos scored in both runs. */
  dimensions: Record<Dimension, number>;
  overall: number;
  /** Repos scored in only one of the two runs; they take no part in the deltas. */
  missing: string[];
  /** "repo/dimension" pairs, and "mean/dimension" for the mean over repos, that fell by more than 2 points. */
  regressions: string[];
  /** Overall rose and no dimension regressed anywhere. */
  improved: boolean;
}

type Scored = Extract<RepoResult, { status: "scored" }>;
const scoredOf = (run: QualityRun) =>
  new Map(
    run.repos.flatMap((r): [string, Scored][] => (r.status === "scored" ? [[r.repoId, r]] : [])),
  );
const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** Changes from `baseline` to `candidate` over the repos both scored; runs on different sets do not compare. */
export function compareRuns(baseline: QualityRun, candidate: QualityRun): Comparison {
  if (baseline.setHash !== candidate.setHash) {
    throw new Error(
      `${baseline.label} and ${candidate.label} ran different eval sets; they cannot be compared`,
    );
  }
  const before = scoredOf(baseline);
  const after = scoredOf(candidate);
  const ids = baseline.repos.map((r) => r.repoId).filter((id) => before.has(id) && after.has(id));
  const missing = [...new Set([...baseline.repos, ...candidate.repos].map((r) => r.repoId))].filter(
    (id) => !ids.includes(id),
  );

  const repos = ids.map((repoId): RepoComparison => {
    const [b, c] = [before.get(repoId) as Scored, after.get(repoId) as Scored];
    const deltas = Object.fromEntries(
      DIMENSIONS.map((d) => [d, round2(c.scores[d].score - b.scores[d].score)]),
    ) as Record<Dimension, number>;
    return {
      repoId,
      deltas,
      overall: round2(c.overall - b.overall),
      regressions: DIMENSIONS.filter((d) => deltas[d] < REGRESSION_POINTS),
    };
  });
  const dimensions = Object.fromEntries(
    DIMENSIONS.map((d) => [d, round2(mean(repos.map((r) => r.deltas[d])))]),
  ) as Record<Dimension, number>;
  const overall = round2(mean(repos.map((r) => r.overall)));
  const regressions = [
    ...repos.flatMap((r) => r.regressions.map((d) => `${r.repoId}/${d}`)),
    ...DIMENSIONS.filter((d) => dimensions[d] < REGRESSION_POINTS).map((d) => `mean/${d}`),
  ];
  return {
    baseline: baseline.label,
    candidate: candidate.label,
    repos,
    dimensions,
    overall,
    missing,
    regressions,
    improved: repos.length > 0 && overall > 0 && regressions.length === 0,
  };
}

const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export function renderComparisonMarkdown(c: Comparison): string {
  const head = `| repo | ${DIMENSIONS.join(" | ")} | overall |`;
  const rule = `|${"---|".repeat(DIMENSIONS.length + 2)}`;
  const row = (name: string, d: Record<Dimension, number>, overall: number) =>
    `| ${name} | ${DIMENSIONS.map((k) => signed(d[k])).join(" | ")} | ${signed(overall)} |`;
  const verdict = c.improved
    ? "Improved: overall rose and no dimension regressed."
    : c.regressions.length > 0
      ? `Regressed: ${c.regressions.join(", ")} fell by more than ${-REGRESSION_POINTS} points.`
      : "Not improved: overall did not rise.";
  return [
    `# Wiki quality: ${c.baseline} -> ${c.candidate}`,
    "",
    verdict,
    "",
    head,
    rule,
    ...c.repos.map((r) => row(r.repoId, r.deltas, r.overall)),
    row("**mean**", c.dimensions, c.overall),
    ...(c.missing.length === 0
      ? []
      : ["", `Not scored in both runs, left out: ${c.missing.join(", ")}.`]),
    "",
  ].join("\n");
}
