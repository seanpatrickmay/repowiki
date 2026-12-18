import { describe, expect, it } from "vitest";
import { evalSetHash, loadEvalSet, QualityEvalSet } from "./eval-set.ts";
import { WEB_ENTRY } from "./test-fixtures.ts";

describe("the shipped eval set", () => {
  const set = loadEvalSet();

  it("has 6 pinned repos of diverse kinds", () => {
    expect(set.repos).toHaveLength(6);
    expect(set.repos.filter((r) => r.kind === "web-app").length).toBeGreaterThanOrEqual(3);
    for (const kind of ["cli", "library", "monorepo"] as const) {
      expect(set.repos.some((r) => r.kind === kind)).toBe(true);
    }
    expect(new Set(set.repos.map((r) => r.id)).size).toBe(6);
  });

  it("gives every repo a non-empty hand-written ground truth and every web app a run hint", () => {
    for (const r of set.repos) {
      expect(r.groundTruthSource).toBe("readme-author-written");
      expect(r.groundTruth.length).toBeGreaterThanOrEqual(4);
      expect(Boolean(r.run)).toBe(r.kind === "web-app");
    }
  });

  it("hashes stably", () => {
    expect(evalSetHash(set)).toBe(evalSetHash(loadEvalSet()));
  });
});

describe("QualityEvalSet", () => {
  const parse = (repos: unknown[]) => QualityEvalSet.safeParse({ version: 1, repos });

  it("accepts a valid entry", () => expect(parse([WEB_ENTRY]).success).toBe(true));
  it("rejects a duplicate id", () => expect(parse([WEB_ENTRY, WEB_ENTRY]).success).toBe(false));
  it("rejects a web app without a run hint", () => {
    const { run: _run, ...bare } = WEB_ENTRY;
    expect(parse([bare]).success).toBe(false);
  });
  it("rejects an empty ground truth", () =>
    expect(parse([{ ...WEB_ENTRY, groundTruth: [] }]).success).toBe(false));
  it("rejects a keyword list that is too short", () => {
    const [first, ...rest] = WEB_ENTRY.groundTruth;
    expect(
      parse([{ ...WEB_ENTRY, groundTruth: [{ ...first, keywords: ["a", "b"] }, ...rest] }]).success,
    ).toBe(false);
  });
});
