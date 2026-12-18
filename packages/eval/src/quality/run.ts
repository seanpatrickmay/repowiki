import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { IsoDateTime, Sha256Hex, type WikiExport } from "@repowiki/core";
import type { Provider } from "@repowiki/llm";
import { z } from "zod";
import { evalSetHash, type QualityEvalSet, RepoKind } from "./eval-set.ts";
import { assertIndependent, judgeWiki } from "./judge-quality.ts";
import { Dimension, round2, Scores, weightedOverall } from "./rubric.ts";
import { scoreWiki } from "./scorers.ts";

const JudgeSummary = z.object({
  pages: z.int().nonnegative(),
  mean: z.number().min(0).max(5),
  byDimension: z.record(Dimension, z.number()),
  reasons: z.array(z.string()),
});

export const RepoResult = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("scored"),
    repoId: z.string().min(1),
    kind: RepoKind,
    scores: Scores,
    overall: z.number().min(0).max(100),
    judge: JudgeSummary.nullable(),
  }),
  z.object({
    status: z.literal("missing"),
    repoId: z.string().min(1),
    kind: RepoKind,
    reason: z.string().min(1),
  }),
]);
export type RepoResult = z.infer<typeof RepoResult>;

export const QualityRun = z.object({
  label: z.string().min(1),
  createdAt: IsoDateTime,
  setHash: Sha256Hex,
  /** The model that wrote the wiki pages (the most common page model), or null with no wiki. */
  generatorModel: z.string().nullable(),
  /** Null when no LLM judge ran. */
  judge: z
    .object({ model: z.string().min(1), pages: z.int().nonnegative(), mean: z.number() })
    .nullable(),
  repos: z.array(RepoResult),
  /** Mean of the scored repos' overall scores; null when none was scored. */
  overall: z.number().min(0).max(100).nullable(),
});
export type QualityRun = z.infer<typeof QualityRun>;

export interface LoadedWiki {
  wiki: WikiExport;
  sources: ReadonlyMap<string, string>;
}

export interface QualityRunOptions {
  set: QualityEvalSet;
  label: string;
  /** The repo's wiki and its source at the wiki's commit, or null when there is none. */
  loadWiki: (repoId: string) => LoadedWiki | null | Promise<LoadedWiki | null>;
  judge?: { provider: Provider; model: string; generatorModel: string };
  outDir: string;
  now: () => Date;
}

const LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const runPath = (outDir: string, label: string) => join(outDir, `${label}.json`);

function modalModel(wikis: LoadedWiki[]): string | null {
  const counts = new Map<string, number>();
  for (const { wiki } of wikis)
    for (const p of wiki.pages) counts.set(p.model, (counts.get(p.model) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/**
 * Scores every repo of the set that has a wiki, writes `<outDir>/<label>.json` and returns it.
 * A repo with no wiki is recorded as missing, never as 0. Throws, before any call, when the label
 * is taken or the judge is the generator.
 */
export async function runQuality(
  options: QualityRunOptions,
): Promise<{ run: QualityRun; path: string }> {
  const { set, label, outDir } = options;
  if (!LABEL.test(label))
    throw new Error(`label ${JSON.stringify(label)} must be letters, digits, . _ -`);
  const path = runPath(outDir, label);
  if (existsSync(path))
    throw new Error(`${path} exists; choose another label (runs are never overwritten)`);

  const loaded: LoadedWiki[] = [];
  const repos: RepoResult[] = [];
  let judged = { pages: 0, sum: 0 };
  for (const entry of set.repos) {
    const found = await options.loadWiki(entry.id);
    if (found === null) {
      repos.push({
        status: "missing",
        repoId: entry.id,
        kind: entry.kind,
        reason: "no wiki found",
      });
      continue;
    }
    loaded.push(found);
    const scores = scoreWiki(found.wiki, found.sources, entry);
    let judge: z.infer<typeof JudgeSummary> | null = null;
    if (options.judge !== undefined) {
      assertIndependent(options.judge.generatorModel, options.judge.model);
      const j = await judgeWiki(options.judge, found.wiki, found.sources, entry);
      if (j.pages > 0) {
        judge = { pages: j.pages, mean: j.mean, byDimension: j.byDimension, reasons: j.reasons };
        judged = { pages: judged.pages + j.pages, sum: judged.sum + j.mean * j.pages };
      }
    }
    repos.push({
      status: "scored",
      repoId: entry.id,
      kind: entry.kind,
      scores,
      overall: weightedOverall(scores),
      judge,
    });
  }

  const scored = repos.flatMap((r) => (r.status === "scored" ? [r.overall] : []));
  const run = QualityRun.parse({
    label,
    createdAt: options.now().toISOString(),
    setHash: evalSetHash(set),
    generatorModel: modalModel(loaded),
    judge:
      options.judge === undefined
        ? null
        : {
            model: options.judge.model,
            pages: judged.pages,
            mean: judged.pages === 0 ? 0 : round2(judged.sum / judged.pages),
          },
    repos,
    overall: scored.length === 0 ? null : round2(scored.reduce((a, b) => a + b, 0) / scored.length),
  });
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path, `${JSON.stringify(run, null, 2)}\n`, { flag: "wx" });
  return { run, path };
}

export function readQualityRun(outDir: string, label: string): QualityRun {
  if (!LABEL.test(label))
    throw new Error(`label ${JSON.stringify(label)} must be letters, digits, . _ -`);
  const path = runPath(outDir, label);
  if (!existsSync(path)) throw new Error(`no run at ${path}`);
  return QualityRun.parse(JSON.parse(readFileSync(path, "utf8")));
}
