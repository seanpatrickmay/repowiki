import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LLMS_TXT_EXPORT_PATH, LLMS_TXT_FILE, renderLlmsTxt } from "@repowiki/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { copyScreenshots, withPresentScreenshots, writeSiteRoot } from "./site-root.ts";
import { fixtureExport } from "./test-fixtures.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "repowiki-site-root-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("writeSiteRoot", () => {
  it("writes the export it validated and the llms.txt rendered from it, side by side", () => {
    const wiki = fixtureExport();
    writeSiteRoot(dir, wiki);
    expect(readdirSync(dir).sort()).toEqual([LLMS_TXT_EXPORT_PATH, LLMS_TXT_FILE].sort());
    expect(readFileSync(join(dir, LLMS_TXT_EXPORT_PATH), "utf8")).toBe(
      `${JSON.stringify(wiki, null, 2)}\n`,
    );
    expect(readFileSync(join(dir, LLMS_TXT_FILE), "utf8")).toBe(renderLlmsTxt(wiki));
  });
});

const shot = (file: string) => ({
  file,
  caption: "Signals: the running app at /",
  route: "/",
  width: 1280,
  height: 800,
  sha256: "a".repeat(64),
  capturedAt: "2026-12-17T00:00:00Z",
});
const withShots = () => ({
  ...fixtureExport(),
  screenshots: {
    report: {
      status: "captured" as const,
      reason: "2 screenshots",
      stack: null,
      at: "2026-12-17T00:00:00Z",
    },
    byFeature: {
      signals: [shot("screenshots/signals/home.png"), shot("screenshots/signals/gone.png")],
    },
  },
});

describe("screenshots in the built site", () => {
  it("keeps only the shots whose image file exists, and copies exactly those", () => {
    const from = join(dir, "wiki");
    mkdirSync(join(from, "screenshots", "signals"), { recursive: true });
    writeFileSync(join(from, "screenshots", "signals", "home.png"), "png");
    const wiki = withPresentScreenshots(withShots(), from);
    expect(wiki.screenshots?.byFeature.signals?.map((s) => s.file)).toEqual([
      "screenshots/signals/home.png",
    ]);
    const out = join(dir, "site");
    mkdirSync(out);
    expect(copyScreenshots(out, wiki, from)).toBe(1);
    expect(existsSync(join(out, "screenshots", "signals", "home.png"))).toBe(true);
    expect(existsSync(join(out, "screenshots", "signals", "gone.png"))).toBe(false);
  });

  it("returns the same export when nothing is dropped or there are no screenshots", () => {
    const plain = fixtureExport();
    expect(withPresentScreenshots(plain, dir)).toBe(plain);
  });
});
