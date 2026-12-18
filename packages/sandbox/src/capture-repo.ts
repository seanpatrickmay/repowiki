import type { WikiScreenshots } from "@repowiki/core";
import { captureShots, discoverPages, isolatedContext, openBrowser } from "./capture.ts";
import type { DockerCli } from "./docker.ts";
import { type FeatureInput, planShots } from "./match.ts";
import { detectPlan, type RunPlan } from "./plan.ts";
import { NotRunnable, type SandboxLimits, startSandbox } from "./run.ts";
import type { ScreenshotSink } from "./sink.ts";

export interface CaptureRepoOptions {
  /** A checkout of the repository (read only: the sandbox copies it, never writes in it). */
  sourceDir: string;
  /** The wiki's features: the same list the generator documents. */
  features: readonly FeatureInput[];
  sink: ScreenshotSink;
  /** Skip detection and use this plan (eval-set run hints). */
  plan?: RunPlan;
  cli?: DockerCli;
  limits?: Partial<SandboxLimits>;
  perFeature?: number;
  now?: () => Date;
  log?: (line: string) => void;
}

/**
 * Boot the repository in the sandbox, crawl it, capture the pages that match the wiki's features
 * and describe the result. An unrunnable repository is a normal outcome, never an exception: the
 * report says `not-runnable` with the reason, and the wiki renders without screenshots.
 */
export async function captureRepo(options: CaptureRepoOptions): Promise<WikiScreenshots> {
  const log = options.log ?? (() => {});
  const now = options.now ?? (() => new Date());
  const report = (
    status: WikiScreenshots["report"]["status"],
    reason: string,
    stack: string | null,
  ) => ({
    report: { status, reason: reason.slice(0, 500), stack, at: now().toISOString() },
    byFeature: {},
  });

  let plan = options.plan;
  if (!plan) {
    const detected = await detectPlan(options.sourceDir);
    if (!detected.runnable) {
      log(`not runnable: ${detected.reason}`);
      return report("not-runnable", detected.reason, null);
    }
    plan = detected.plan;
  }
  let sandbox: Awaited<ReturnType<typeof startSandbox>>;
  try {
    sandbox = await startSandbox(plan, options.sourceDir, {
      cli: options.cli,
      limits: options.limits,
      log,
    });
  } catch (error) {
    if (error instanceof NotRunnable) {
      log(`not runnable (${error.step}): ${error.message}`);
      return report("not-runnable", `${error.step}: ${error.message}`, plan.stack);
    }
    throw error;
  }
  try {
    const browser = await openBrowser(sandbox.url);
    try {
      let blocked = 0;
      const context = await isolatedContext(browser, sandbox.url, () => {
        blocked += 1;
      });
      const pages = await discoverPages(context, sandbox.url);
      log(`discovered ${pages.length} pages`);
      for (const p of pages) {
        log(
          `  ${p.route} "${p.title}" h=[${p.headings.join(" | ")}] s=[${(p.signals ?? []).join(", ")}]`,
        );
      }
      const shots = planShots(options.features, pages, { perFeature: options.perFeature });
      const byFeature = await captureShots(context, sandbox.url, shots, options.sink, { now, log });
      const count = Object.values(byFeature).reduce((n, list) => n + list.length, 0);
      if (blocked > 0) log(`blocked ${blocked} requests to other origins`);
      if (count === 0) {
        return report(
          "no-features-matched",
          `${pages.length} pages found, none matched a documented feature`,
          plan.stack,
        );
      }
      return {
        report: {
          status: "captured",
          reason: `${count} screenshots across ${Object.keys(byFeature).length} features from ${pages.length} pages`,
          stack: plan.stack,
          at: now().toISOString(),
        },
        byFeature,
      };
    } finally {
      await browser.close();
    }
  } finally {
    await sandbox.stop();
  }
}
