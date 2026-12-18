import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { WikiExport } from "@repowiki/core";
import type { LoadedWiki } from "./run.ts";

/** Where a repo's wiki and checkout are: `<wikis>/<id>/export.json`, source in `<repos>/<id>` or `<wikis>/<id>/src`. */
export function wikiDirLoader(wikisDir: string, reposDir: string | null) {
  return (repoId: string): LoadedWiki | null => {
    const exportPath = join(wikisDir, repoId, "export.json");
    if (!existsSync(exportPath)) return null;
    const wiki = WikiExport.parse(JSON.parse(readFileSync(exportPath, "utf8")));
    const checkout = reposDir === null ? join(wikisDir, repoId, "src") : join(reposDir, repoId);
    if (!existsSync(checkout) || !statSync(checkout).isDirectory()) {
      throw new Error(
        `no checkout of ${repoId} at ${checkout}; pass --repos or put the source in <wikis>/${repoId}/src`,
      );
    }
    const sources = new Map<string, string>();
    for (const page of wiki.pages) {
      for (const section of page.sections) {
        for (const claim of section.claims) {
          for (const c of claim.citations) {
            if (c.kind !== "code" || sources.has(c.path)) continue;
            const file = join(checkout, c.path);
            if (existsSync(file) && statSync(file).isFile())
              sources.set(c.path, readFileSync(file, "utf8"));
          }
        }
      }
    }
    return { wiki, sources };
  };
}
