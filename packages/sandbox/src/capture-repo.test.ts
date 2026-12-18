import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WikiScreenshots } from "@repowiki/core";
import { describe, expect, it } from "vitest";
import { captureRepo } from "./capture-repo.ts";
import type { DockerCli } from "./docker.ts";
import { fsSink } from "./sink.ts";

const features = [{ id: "a", title: "Alpha", words: [] }];
const noDocker: DockerCli = {
  async exec() {
    throw new Error("docker must not be called");
  },
};
const at = () => new Date("2026-12-17T00:00:00Z");

describe("captureRepo for an unrunnable repository", () => {
  it("reports not-runnable with the reason and never touches docker or the sink", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lib-"));
    await writeFile(join(dir, "README.md"), "a library");
    const puts: string[] = [];
    const result = await captureRepo({
      sourceDir: dir,
      features,
      sink: { put: async (key) => void puts.push(key) },
      cli: noDocker,
      now: at,
    });
    expect(WikiScreenshots.parse(result).report.status).toBe("not-runnable");
    expect(result.report.reason).toMatch(/no web entry point/);
    expect(result.byFeature).toEqual({});
    expect(puts).toEqual([]);
  });
});

describe("fsSink", () => {
  it("writes under its root and refuses keys that escape it", async () => {
    const root = await mkdtemp(join(tmpdir(), "sink-"));
    const sink = fsSink(root);
    await sink.put("screenshots/a/home.png", new Uint8Array([1, 2, 3]), "image/png");
    expect([...(await readFile(join(root, "screenshots/a/home.png")))]).toEqual([1, 2, 3]);
    await expect(sink.put("../evil.png", new Uint8Array(), "image/png")).rejects.toThrow();
    await expect(sink.put("/abs.png", new Uint8Array(), "image/png")).rejects.toThrow();
  });
});
