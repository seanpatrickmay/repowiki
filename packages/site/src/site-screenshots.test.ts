import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fixtureExport } from "./test-fixtures.ts";
import { type BuiltSite, brokenLinks, buildFixtureSite } from "./test-site.ts";

const shot = (name: string, caption: string) => ({
  file: `screenshots/signals/${name}.png`,
  caption,
  route: `/${name}`,
  width: 1280,
  height: 800,
  sha256: "a".repeat(64),
  capturedAt: "2026-12-17T00:00:00Z",
});
const captured = {
  ...fixtureExport(),
  screenshots: {
    report: {
      status: "captured" as const,
      reason: "1 screenshot",
      stack: "node-app",
      at: "2026-12-17T00:00:00Z",
    },
    // `ghost.png` is named but not on disk: it must not become a broken image.
    byFeature: {
      signals: [shot("feed", "Signal ingestion: the running app at /feed"), shot("ghost", "Ghost")],
    },
  },
};
const notRunnable = {
  ...fixtureExport(),
  screenshots: {
    report: {
      status: "not-runnable" as const,
      reason: "no web entry point found",
      stack: null,
      at: "2026-12-17T00:00:00Z",
    },
    byFeature: {},
  },
};

let withShots: BuiltSite;
let without: BuiltSite;
beforeAll(() => {
  withShots = buildFixtureSite(["--base", "wiki/demo"], captured, "site", {
    "screenshots/signals/feed.png": "png-bytes",
  });
  without = buildFixtureSite([], notRunnable);
}, 240_000);
afterAll(() => {
  withShots?.cleanup();
  without?.cleanup();
});

describe("a site built from a wiki with screenshots", () => {
  it("embeds each captured image with its caption in the feature's page, under the base", () => {
    const html = withShots.read("wiki/signals/index.html");
    expect(html).toContain('<h2 id="in-the-running-app">In the running app</h2>');
    expect(html).toContain('src="/wiki/demo/screenshots/signals/feed.png"');
    expect(html).toContain("<figcaption>Signal ingestion: the running app at /feed</figcaption>");
    expect(html).toContain('href="#in-the-running-app"');
  });

  it("copies the image and drops the one whose file is missing, leaving no broken image", () => {
    expect(existsSync(join(withShots.outDir, "screenshots/signals/feed.png"))).toBe(true);
    expect(existsSync(join(withShots.outDir, "screenshots/signals/ghost.png"))).toBe(false);
    expect(withShots.read("wiki/signals/index.html")).not.toContain("ghost.png");
    expect(brokenLinks(withShots.outDir, "/wiki/demo/").broken).toEqual([]);
  });

  it("shows no screenshots on a past revision's page", () => {
    expect(withShots.read("wiki/signals/history/1/index.html")).not.toContain("in-the-running-app");
  });
});

describe("a site built from a wiki whose repository was not runnable", () => {
  it("renders every page cleanly with no figure and no broken link", () => {
    const html = without.read("wiki/signals/index.html");
    expect(html).not.toContain("in-the-running-app");
    expect(html).not.toContain("<img");
    expect(existsSync(join(without.outDir, "screenshots"))).toBe(false);
    expect(brokenLinks(without.outDir).broken).toEqual([]);
  });
});
