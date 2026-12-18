import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { assertImageAllowed, detectPlan, IMAGES } from "./plan.ts";

async function repo(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "plan-"));
  for (const [name, body] of Object.entries(files)) await writeFile(join(dir, name), body);
  return dir;
}

describe("detectPlan", () => {
  it("plans an Eleventy site", async () => {
    const d = await detectPlan(
      await repo({
        "package.json": JSON.stringify({ devDependencies: { "@11ty/eleventy": "3" } }),
      }),
    );
    expect(d.runnable && d.plan.stack).toBe("node-eleventy");
  });
  it("plans a node app with a start script", async () => {
    const d = await detectPlan(
      await repo({ "package.json": JSON.stringify({ scripts: { start: "node ." } }) }),
    );
    expect(d.runnable && d.plan.start).toBe("npm start");
  });
  it("plans a static site", async () => {
    const d = await detectPlan(await repo({ "index.html": "<h1>hi</h1>" }));
    expect(d.runnable && d.plan.port).toBe(8000);
  });
  it("calls a library, a bare Python project and an empty repo not runnable, with a reason", async () => {
    for (const files of [
      { "package.json": JSON.stringify({ scripts: { test: "x" } }) },
      { "package.json": "{" },
      { "requirements.txt": "flask" },
      { "README.md": "hi" },
    ] as Record<string, string>[]) {
      const d = await detectPlan(await repo(files));
      expect(d.runnable).toBe(false);
      expect(!d.runnable && d.reason.length).toBeGreaterThan(5);
    }
  });
});

describe("assertImageAllowed", () => {
  it("allows the pinned images only", () => {
    expect(() => assertImageAllowed(IMAGES.node)).not.toThrow();
    expect(() => assertImageAllowed("ubuntu:latest")).toThrow();
    // A bare tag is refused: only the digest-pinned reference runs.
    expect(() => assertImageAllowed("node:22-alpine")).toThrow();
    for (const image of Object.values(IMAGES)) expect(image).toMatch(/@sha256:[0-9a-f]{64}$/);
  });
});
