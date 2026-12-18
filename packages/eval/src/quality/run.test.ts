import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { INGEST_PY } from "@repowiki/core/test-fixtures";
import type { GenerateRequest, Provider } from "@repowiki/llm";
import { describe, expect, it } from "vitest";
import { compareRuns, renderComparisonMarkdown } from "./compare.ts";
import { evalSetHash, QualityEvalSet } from "./eval-set.ts";
import { wikiDirLoader } from "./load.ts";
import { type LoadedWiki, QualityRun, readQualityRun, runQuality } from "./run.ts";
import { capturedWith, LIB_ENTRY, page, SOURCES, WEB_ENTRY, wikiOf } from "./test-fixtures.ts";

const set = QualityEvalSet.parse({ version: 1, repos: [WEB_ENTRY, LIB_ENTRY] });
const tmp = () => mkdtempSync(join(tmpdir(), "quality-"));
const now = () => new Date("2026-12-01T00:00:00Z");
const texts = ["Every chunk becomes a signal.", "Records and deliverables use crud."];
const pages = () => [page("signals", texts), page("deliverables", texts)];
const loader =
  (wiki: ReturnType<typeof wikiOf>, only?: string) =>
  (id: string): LoadedWiki | null =>
    only !== undefined && id !== only ? null : { wiki, sources: SOURCES };

/** A scripted independent judge: always 4s, from a model that is not the generator. */
const judge: { provider: Provider; model: string; generatorModel: string } = {
  provider: {
    async generate<T>(request: GenerateRequest<T>) {
      const output = request.schema.parse({
        accuracy: 4,
        coverage: 4,
        clarity: 4,
        visual: 4,
        reason: "ok",
      });
      return {
        output,
        usage: { in: 1, out: 1, cacheRead: 0, cacheWrite: 0 },
        model: "claude-sonnet-5-5",
      };
    },
  },
  model: "claude-sonnet-5-5",
  generatorModel: "claude-haiku-4-5",
};

describe("runQuality", () => {
  it("scores each repo, records a missing one, writes the run and never overwrites a label", async () => {
    const outDir = tmp();
    const { run, path } = await runQuality({
      set,
      label: "base",
      loadWiki: loader(wikiOf(pages()), "demo"),
      outDir,
      now,
    });
    expect(path).toBe(join(outDir, "base.json"));
    expect(QualityRun.parse(JSON.parse(readFileSync(path, "utf8")))).toEqual(run);
    expect(run.setHash).toBe(evalSetHash(set));
    expect(run.generatorModel).toBe("claude-haiku-4-5");
    expect(run.judge).toBeNull();
    const [web, lib] = run.repos;
    expect(web).toMatchObject({ status: "scored", repoId: "demo" });
    expect(lib).toMatchObject({ status: "missing", repoId: "lib" });
    if (web?.status !== "scored") throw new Error("unreachable");
    expect(web.scores.accuracy.score).toBe(100);
    expect(web.scores.coverage.score).toBe(50);
    expect(run.overall).toBe(web.overall);
    await expect(
      runQuality({ set, label: "base", loadWiki: loader(wikiOf(pages())), outDir, now }),
    ).rejects.toThrow(/exists/);
    expect(readQualityRun(outDir, "base")).toEqual(run);
  });

  it("rejects a label that would leave the out dir", async () => {
    await expect(
      runQuality({ set, label: "../x", loadWiki: loader(wikiOf(pages())), outDir: tmp(), now }),
    ).rejects.toThrow(/label/);
  });

  it("records the judge, and refuses one that is the generator before calling it", async () => {
    const outDir = tmp();
    const { run } = await runQuality({
      set,
      label: "j",
      loadWiki: loader(wikiOf(pages())),
      judge,
      outDir,
      now,
    });
    expect(run.judge).toEqual({ model: "claude-sonnet-5-5", pages: 4, mean: 4 });
    await expect(
      runQuality({
        set,
        label: "k",
        loadWiki: loader(wikiOf(pages())),
        judge: { ...judge, generatorModel: "claude-sonnet-5-5" },
        outDir,
        now,
      }),
    ).rejects.toThrow(/different model/);
  });
});

describe("wikiDirLoader", () => {
  it("reads the export and only the cited source, and says so when the checkout is missing", () => {
    const dir = tmp();
    mkdirSync(join(dir, "demo", "src", "src", "signals"), { recursive: true });
    writeFileSync(join(dir, "demo", "export.json"), JSON.stringify(wikiOf(pages())));
    expect(() => wikiDirLoader(dir, null)("demo")).not.toThrow();
    writeFileSync(join(dir, "demo", "src", "src", "signals", "ingest.py"), INGEST_PY);
    const loaded = wikiDirLoader(dir, null)("demo");
    expect([...(loaded?.sources.keys() ?? [])]).toEqual(["src/signals/ingest.py"]);
    expect(wikiDirLoader(dir, null)("lib")).toBeNull();
    expect(() => wikiDirLoader(dir, join(dir, "elsewhere"))("demo")).toThrow(/no checkout/);
  });
});

describe("compareRuns", () => {
  const run = async (label: string, wiki: ReturnType<typeof wikiOf>, only?: string) =>
    (await runQuality({ set, label, loadWiki: loader(wiki, only), outDir: tmp(), now })).run;

  it("flags a regression and does not call it an improvement", async () => {
    const base = await run("a", wikiOf(pages(), capturedWith("signals")));
    const worse = await run(
      "b",
      wikiOf([page("signals", ["Nothing to see."])], capturedWith("signals")),
    );
    const c = compareRuns(base, worse);
    expect(c.regressions.length).toBeGreaterThan(0);
    expect(c.improved).toBe(false);
    expect(renderComparisonMarkdown(c)).toContain("Regressed");
  });

  it("leaves a repo scored in one run only out of the deltas, and lists it", async () => {
    const base = await run("a", wikiOf(pages()), "demo");
    const cand = await run("b", wikiOf(pages()));
    const c = compareRuns(base, cand);
    expect(c.missing).toEqual(["lib"]);
    expect(c.repos.map((r) => r.repoId)).toEqual(["demo"]);
    expect(c.overall).toBe(0);
    expect(c.improved).toBe(false);
    expect(renderComparisonMarkdown(c)).toContain("left out: lib");
  });

  it("refuses runs on different sets", async () => {
    const base = await run("a", wikiOf(pages()));
    expect(() => compareRuns(base, { ...base, setHash: "1".repeat(64) })).toThrow(
      /different eval sets/,
    );
  });
});

describe("end to end: screenshots on three features of a web app", () => {
  it("measures a gain in visual and overall, with no regression elsewhere", async () => {
    const outDir = tmp();
    const names = ["signals", "deliverables", "search", "login"];
    const same = () => names.map((n) => page(n, texts));
    const set1 = QualityEvalSet.parse({ version: 1, repos: [WEB_ENTRY] });
    const go = (label: string, wiki: ReturnType<typeof wikiOf>) =>
      runQuality({ set: set1, label, loadWiki: loader(wiki), judge, outDir, now });

    await go("baseline", wikiOf(same()));
    await go("candidate", wikiOf(same(), capturedWith("signals", "deliverables", "search")));

    const c = compareRuns(readQualityRun(outDir, "baseline"), readQualityRun(outDir, "candidate"));
    expect(c.dimensions.visual).toBe(100);
    expect(c.overall).toBe(20);
    expect(c.dimensions).toMatchObject({ accuracy: 0, coverage: 0, clarity: 0 });
    expect(c.regressions).toEqual([]);
    expect(c.improved).toBe(true);
    expect(renderComparisonMarkdown(c)).toContain("Improved");
  });
});
