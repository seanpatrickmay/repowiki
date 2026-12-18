import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { WikiExport, WikiScreenshots } from "@repowiki/core";
import { quality } from "@repowiki/eval";
import { captureRepo, type FeatureInput, fsSink, RunPlan } from "@repowiki/sandbox";
import { CliError } from "./manifest-cli.ts";
import { resolveOutDir } from "./out-dir.ts";
import { exitWithError } from "./wiki-cli.ts";

const USAGE =
  "usage: pnpm sandbox:capture --source <checkout> --out <wiki dir> (--export <export.json> | --eval-id <id>) [--per-feature n]";

/**
 * pnpm sandbox:capture: boot a checkout in the hardened sandbox, capture the pages that match the
 * wiki's features, and write `screenshots/` and `screenshots.json` into the wiki directory. Runs
 * the repository's code only inside Docker, with no environment and no secrets; reads the
 * checkout, writes only under --out.
 */
async function main(): Promise<void> {
  let values: ReturnType<typeof parse>["values"];
  try {
    values = parse(process.argv.slice(2)).values;
  } catch (err) {
    throw new CliError(USAGE, { cause: err });
  }
  if (!values.source || !values.out || !values.export === !values["eval-id"]) {
    throw new CliError(USAGE);
  }
  const source = resolve(values.source);
  const out = resolveOutDir(source, values.out);
  if (out === null) throw new CliError(`--out ${values.out} is inside the repository or unusable`);

  let features: FeatureInput[];
  let plan: RunPlan | undefined;
  if (values.export) {
    const wiki = WikiExport.parse(JSON.parse(readFileSync(resolve(values.export), "utf8")));
    features = wiki.manifest.features
      .filter((f) => f.status.kind === "active")
      .map((f) => ({ id: f.id, title: f.title, words: f.aliases }));
  } else {
    const entry = quality.loadEvalSet().repos.find((r) => r.id === values["eval-id"]);
    if (!entry) throw new CliError(`no eval-set repo ${values["eval-id"]}`);
    features = entry.groundTruth.map((f) => ({ id: f.id, title: f.title, words: f.keywords }));
    if (entry.run) {
      const hint = entry.run;
      const node = /node|eleventy/.test(hint.stack);
      const python = /flask|python/.test(hint.stack);
      plan = RunPlan.parse({
        stack: hint.stack,
        installImage: node ? "node:22-alpine" : "python:3.12-slim",
        runImage: node ? "node:22-alpine" : python ? "python:3.12-slim" : "python:3.12-alpine",
        install: hint.install,
        start: hint.start,
        port: hint.port,
        healthPath: hint.healthPath,
      });
    }
  }

  const screenshots = await captureRepo({
    sourceDir: source,
    features,
    sink: fsSink(out),
    plan,
    perFeature: values["per-feature"] ? Number(values["per-feature"]) : undefined,
    log: (line) => console.error(`[sandbox] ${line}`),
  });
  writeFileSync(
    `${out}/screenshots.json`,
    `${JSON.stringify(WikiScreenshots.parse(screenshots), null, 2)}\n`,
  );
  const count = Object.values(screenshots.byFeature).reduce((n, list) => n + list.length, 0);
  console.log(
    `${screenshots.report.status}: ${screenshots.report.reason} (${count} screenshots) -> ${out}`,
  );
}

function parse(args: string[]) {
  return parseArgs({
    args,
    options: {
      source: { type: "string" },
      out: { type: "string" },
      export: { type: "string" },
      "eval-id": { type: "string" },
      "per-feature": { type: "string" },
    },
    allowPositionals: false,
  });
}

main().catch(exitWithError);
