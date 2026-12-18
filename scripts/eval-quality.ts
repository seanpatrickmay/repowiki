import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { quality } from "@repowiki/eval";
import {
  createClaudeProvider,
  createLedger,
  DEFAULT_MODELS,
  LlmError,
  type Provider,
} from "@repowiki/llm";
import { CliError } from "./manifest-cli.ts";
import { resolveOutDir } from "./out-dir.ts";
import { exitWithError } from "./wiki-cli.ts";

const USAGE =
  "usage: pnpm eval:quality run --label <name> --wikis <dir> [--repos <dir>] [--judge] [--out dir]\n       pnpm eval:quality compare <baseline-label> <candidate-label> [--out dir]";

const KEYLESS =
  "ANTHROPIC_API_KEY is not set, so --judge cannot run: add it to a .env file in this directory, or run without --judge for the deterministic scores only";

/** The Claude provider, built on its first call so a run without --judge needs no key. */
function lazyJudgeProvider(judgeModel: string): Provider {
  let claude: Provider | undefined;
  return {
    generate: (request) => {
      if (!process.env.ANTHROPIC_API_KEY) throw new LlmError(KEYLESS);
      claude ??= createClaudeProvider({
        models: { ...DEFAULT_MODELS, evalJudge: judgeModel },
        ledger: createLedger(),
        runId: "eval-quality",
      });
      return claude.generate(request);
    },
  };
}

/**
 * pnpm eval:quality: scores the wikis of the fixed quality set (packages/eval/quality) on the
 * four-dimension rubric and compares two stored runs. Only `--judge` makes LLM calls. Reads the
 * wikis and checkouts and writes only the run file under --out.
 */
async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(rest);
  } catch (err) {
    throw new CliError(USAGE, { cause: err });
  }
  const { values, positionals } = parsed;
  const out = resolve(values.out ?? join(homedir(), ".repowiki", "eval-quality"));

  if (command === "compare") {
    const [baseline, candidate, ...extra] = positionals;
    if (baseline === undefined || candidate === undefined || extra.length > 0)
      throw new CliError(USAGE);
    const comparison = quality.compareRuns(
      quality.readQualityRun(out, baseline),
      quality.readQualityRun(out, candidate),
    );
    console.log(quality.renderComparisonMarkdown(comparison));
    return;
  }
  if (
    command !== "run" ||
    positionals.length > 0 ||
    values.label === undefined ||
    values.wikis === undefined
  ) {
    throw new CliError(USAGE);
  }
  const set = quality.loadEvalSet();
  const wikis = resolve(values.wikis);
  const repos = values.repos === undefined ? null : resolve(values.repos);
  for (const entry of set.repos) {
    const checkout = repos === null ? join(wikis, entry.id, "src") : join(repos, entry.id);
    if (existsSync(checkout) && resolveOutDir(checkout, out) === null) {
      throw new CliError(
        "refusing to write inside a documented repository; choose an --out path elsewhere",
      );
    }
  }
  const generatorModel = DEFAULT_MODELS.write;
  const judgeModel = quality.modelForJudge(generatorModel);
  if (values.judge && !process.env.ANTHROPIC_API_KEY) throw new CliError(KEYLESS);
  const { run, path } = await quality.runQuality({
    set,
    label: values.label,
    loadWiki: quality.wikiDirLoader(wikis, repos),
    ...(values.judge
      ? { judge: { provider: lazyJudgeProvider(judgeModel), model: judgeModel, generatorModel } }
      : {}),
    outDir: out,
    now: () => new Date(),
  });
  for (const r of run.repos) {
    console.log(
      r.status === "missing" ? `${r.repoId}: missing (${r.reason})` : `${r.repoId}: ${r.overall}`,
    );
  }
  console.log(
    `overall: ${run.overall ?? "none scored"}${run.judge === null ? " (no LLM judge)" : ` (judge ${run.judge.model}: ${run.judge.mean}/5 over ${run.judge.pages} pages)`}`,
  );
  console.log(`wrote ${path}`);
}

function parse(args: string[]) {
  return parseArgs({
    args,
    allowPositionals: true,
    options: {
      label: { type: "string" },
      wikis: { type: "string" },
      repos: { type: "string" },
      out: { type: "string" },
      judge: { type: "boolean" },
    },
  });
}

main().catch(exitWithError);
