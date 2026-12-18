import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  LLMS_TXT_EXPORT_PATH,
  LLMS_TXT_FILE,
  renderLlmsTxt,
  type WikiExport,
} from "@repowiki/core";

/**
 * Puts the wiki's llms.txt and the export it lists at the site's root (F07), both from the one
 * export the build validated, so they always agree even if the export file changed mid-build.
 */
export function writeSiteRoot(outDir: string, wiki: WikiExport): void {
  writeFileSync(join(outDir, LLMS_TXT_EXPORT_PATH), `${JSON.stringify(wiki, null, 2)}\n`);
  writeFileSync(join(outDir, LLMS_TXT_FILE), renderLlmsTxt(wiki));
}

/**
 * The export with only the screenshots whose image file is beside it (`fromDir`), so no page links
 * an image the site does not have. The same object when nothing is dropped.
 */
export function withPresentScreenshots(wiki: WikiExport, fromDir: string): WikiExport {
  if (wiki.screenshots === null) return wiki;
  let dropped = false;
  const byFeature: Record<string, (typeof wiki.screenshots.byFeature)[string]> = {};
  for (const [id, shots] of Object.entries(wiki.screenshots.byFeature)) {
    const present = shots.filter((shot) => existsSync(join(fromDir, shot.file)));
    if (present.length !== shots.length) dropped = true;
    if (present.length > 0) byFeature[id] = present;
  }
  return dropped ? { ...wiki, screenshots: { ...wiki.screenshots, byFeature } } : wiki;
}

/** Copies the screenshots the export names into the site, at the paths the pages link. */
export function copyScreenshots(outDir: string, wiki: WikiExport, fromDir: string): number {
  let copied = 0;
  for (const shots of Object.values(wiki.screenshots?.byFeature ?? {})) {
    for (const shot of shots) {
      const target = join(outDir, shot.file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(fromDir, shot.file), target);
      copied += 1;
    }
  }
  return copied;
}
