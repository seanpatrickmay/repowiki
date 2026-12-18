import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type Claim, contentHash, type Revision, SCHEMA_VERSION, WikiExport } from "@repowiki/core";
import { readScreenshots } from "@repowiki/engine";
import { quality } from "@repowiki/eval";
import { CliError } from "./manifest-cli.ts";
import { resolveOutDir } from "./out-dir.ts";
import { exitWithError } from "./wiki-cli.ts";

/**
 * pnpm standin:wiki --source <checkout> --out <wiki dir> --eval-id <id> [--screenshots <dir>]
 *
 * A wiki written WITHOUT an LLM, for exercising the capture → site → quality-eval path where no
 * ANTHROPIC_API_KEY exists: for each hand-written ground-truth feature of the eval set it picks
 * the files that mention the feature's keywords and writes one extractive, cited claim per file.
 * Citations are real (path, lines, content hash of the checkout). It is not the product's
 * writer; the model is named "standin-extractive" so no report can mistake it for Haiku's work.
 * With --screenshots it carries `<dir>/screenshots.json`, as `wiki:build`'s export does.
 */
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|py|rs|html?|md|njk|liquid|css)$/i;
const SKIP =
  /(^|\/)(node_modules|dist|vendor|tests?|__tests__|migrations|package-lock\.json)(\/|$)/;
const MAX_BYTES = 200_000;

function git(dir: string, ...args: string[]): string {
  return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();
}

function main(): void {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      out: { type: "string" },
      "eval-id": { type: "string" },
      screenshots: { type: "string" },
    },
  });
  if (!values.source || !values.out || !values["eval-id"]) {
    throw new CliError(
      "usage: pnpm standin:wiki --source <checkout> --out <wiki dir> --eval-id <id> [--screenshots <dir>]",
    );
  }
  const source = resolve(values.source);
  const out = resolve(values.out);
  if (resolveOutDir(source, out) === null) {
    throw new CliError("refusing to write inside the documented repository; choose another --out");
  }
  const entry = quality.loadEvalSet().repos.find((r) => r.id === values["eval-id"]);
  if (!entry) throw new CliError(`no eval-set repo ${values["eval-id"]}`);

  const sha = git(source, "rev-parse", "HEAD");
  const commitDate = git(source, "log", "-1", "--format=%cI");
  const files = git(source, "ls-files")
    .split("\n")
    .filter((p) => SOURCE_FILE.test(p) && !SKIP.test(p));
  const texts = new Map<string, string[]>();
  for (const path of files) {
    const text = readFileSync(join(source, path), "utf8");
    if (text.length <= MAX_BYTES) texts.set(path, text.replace(/\r\n?/g, "\n").split("\n"));
  }

  const features = entry.groundTruth;
  const membership: Record<string, { featureId: string; weight: number }> = {};
  const pages: Revision[] = [];
  const now = "2026-12-17T00:00:00Z";
  for (const feature of features) {
    const ranked = [...texts.entries()]
      .map(([path, lines]) => {
        const hits = feature.keywords.filter((k) =>
          `${path}\n${lines.join("\n")}`.toLowerCase().includes(k),
        );
        const pathHits = feature.keywords.filter((k) => path.toLowerCase().includes(k)).length;
        return { path, lines, hits, score: hits.length + pathHits * 2 };
      })
      .filter((c) => c.hits.length >= 2)
      .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
      .slice(0, 3);
    const claims: Claim[] = ranked.flatMap(({ path, lines, hits }, i) => {
      const at = lines.findIndex((l) => hits.some((k) => l.toLowerCase().includes(k)));
      if (at < 0) return [];
      const start = at + 1;
      const end = Math.min(lines.length, start + 7);
      membership[path] = { featureId: feature.id, weight: 0.7 };
      return [
        {
          id: `${feature.id}-c${i + 1}`,
          text: `${feature.title} is implemented in \`${path}\`, where the code around line ${start} deals with ${hits.slice(0, 3).join(", ")}.`,
          kind: "fact" as const,
          citations: [
            {
              kind: "code" as const,
              path,
              startLine: start,
              endLine: end,
              sha,
              symbol: null,
              contentHash: contentHash(lines.slice(start - 1, end).join("\n")),
            },
          ],
          supports: [],
          staleSince: null,
          hook: false,
        },
      ];
    });
    if (claims.length === 0) continue;
    pages.push({
      id: `${feature.id}-${sha.slice(0, 12)}-1`,
      featureId: feature.id,
      sha,
      commitDate,
      generatedAt: now,
      parentId: null,
      reason: "build",
      pr: null,
      model: "standin-extractive",
      tokens: { in: 0, out: 0, cacheRead: 0, cacheWrite: 0 },
      infobox: {
        files: claims.length,
        loc: claims.reduce((n, c) => {
          const cite = c.citations[0];
          return n + (cite?.kind === "code" ? cite.endLine - cite.startLine + 1 : 0);
        }, 0),
        languages: [],
        entryPoints: [],
        firstCommitDate: commitDate,
        lastCommitDate: commitDate,
      },
      diagram: null,
      seeAlso: [],
      sections: [
        {
          key: "lead",
          claims: [
            {
              id: `${feature.id}-lead`,
              text: `**${feature.title}** is a feature of ${entry.repo}: ${claims.length} source ${claims.length === 1 ? "file implements" : "files implement"} it.`,
              kind: "fact",
              citations: [],
              supports: claims.map((c) => c.id),
              staleSince: null,
              hook: false,
            },
          ],
        },
        { key: "overview", claims },
      ],
    });
  }

  const captured = values.screenshots ? readScreenshots(resolve(values.screenshots)) : null;
  const documented = new Set(pages.map((p) => p.featureId));
  const shots =
    captured === null
      ? null
      : {
          ...captured,
          byFeature: Object.fromEntries(
            Object.entries(captured.byFeature).filter(([id]) => documented.has(id)),
          ),
        };
  const wiki = WikiExport.parse({
    schemaVersion: SCHEMA_VERSION,
    repo: entry.id,
    head: sha,
    exportedAt: now,
    manifest: {
      sha,
      features: pages.map((p) => ({
        id: p.featureId,
        title: features.find((f) => f.id === p.featureId)?.title ?? p.featureId,
        aliases: features.find((f) => f.id === p.featureId)?.keywords ?? [],
        status: { kind: "active" },
        lineage: [{ kind: "create", sha }],
      })),
      membership,
    },
    pages,
    history: Object.fromEntries(pages.map((p) => [p.featureId, [p]])),
    wikipedia: {},
    architecture: [],
    runs: [],
    inflight: null,
    people: null,
    screenshots: shots,
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "export.json"), `${JSON.stringify(wiki, null, 2)}\n`);
  console.log(
    `${entry.id}: ${pages.length}/${features.length} features, ${shots === null ? "no screenshots" : `${Object.keys(shots.byFeature).length} features with screenshots`} -> ${join(out, "export.json")}`,
  );
}

try {
  main();
} catch (error) {
  exitWithError(error);
}
