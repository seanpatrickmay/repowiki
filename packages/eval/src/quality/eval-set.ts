import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { FeatureId, GitSha, Sha256Hex } from "@repowiki/core";
import { z } from "zod";

export const RepoKind = z.enum(["web-app", "cli", "library", "monorepo"]);
export type RepoKind = z.infer<typeof RepoKind>;

/** How to run a web app in a sandbox; hints for the screenshot runner, never used by the scorers. */
export const RunHint = z.object({
  stack: z.string().min(1),
  install: z.array(z.string().min(1)),
  start: z.string().min(1),
  port: z.int().min(1).max(65535),
  healthPath: z.string().startsWith("/"),
});
export type RunHint = z.infer<typeof RunHint>;

/**
 * One main feature of a repository, written from its README by a person: the coverage oracle.
 * The generator never sees it. A page covers it when at least two keywords appear in the page.
 */
export const GroundTruthFeature = z.object({
  id: FeatureId,
  title: z.string().min(1),
  keywords: z.array(z.string().min(1).toLowerCase()).min(3).max(6),
});
export type GroundTruthFeature = z.infer<typeof GroundTruthFeature>;

export const QualityRepo = z
  .object({
    id: FeatureId,
    /** `owner/name` on GitHub. */
    repo: z.string().regex(/^[\w.-]+\/[\w.-]+$/),
    sha: GitSha,
    kind: RepoKind,
    description: z.string().min(1),
    /** Required for a web app, absent otherwise. */
    run: RunHint.optional(),
    groundTruthSource: z.literal("readme-author-written"),
    groundTruth: z.array(GroundTruthFeature).min(4).max(8),
  })
  .superRefine((entry, ctx) => {
    if ((entry.kind === "web-app") !== (entry.run !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "a web-app entry carries a run hint, and no other kind does",
        path: ["run"],
      });
    }
    if (new Set(entry.groundTruth.map((f) => f.id)).size !== entry.groundTruth.length) {
      ctx.addIssue({ code: "custom", message: "duplicate ground-truth id", path: ["groundTruth"] });
    }
  });
export type QualityRepo = z.infer<typeof QualityRepo>;

export const QualityEvalSet = z
  .object({ version: z.literal(1), repos: z.array(QualityRepo).min(1) })
  .superRefine((set, ctx) => {
    for (const key of ["id", "repo"] as const) {
      const values = set.repos.map((r) => r[key]);
      if (new Set(values).size !== values.length) {
        ctx.addIssue({ code: "custom", message: `duplicate ${key}`, path: ["repos"] });
      }
    }
  });
export type QualityEvalSet = z.infer<typeof QualityEvalSet>;

export function parseEvalSet(json: string): QualityEvalSet {
  return QualityEvalSet.parse(JSON.parse(json));
}

/** The fixed set shipped beside this package. */
export const EVAL_SET_PATH = new URL("../../quality/eval-set.json", import.meta.url);

export function loadEvalSet(path: string | URL = EVAL_SET_PATH): QualityEvalSet {
  return parseEvalSet(readFileSync(path, "utf8"));
}

/** SHA-256 of the parsed set, so two runs on different sets are never compared. */
export function evalSetHash(set: QualityEvalSet): string {
  return Sha256Hex.parse(createHash("sha256").update(JSON.stringify(set)).digest("hex"));
}
