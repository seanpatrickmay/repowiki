import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/** How to install and start a repository inside the sandbox. */
export const RunPlan = z.object({
  stack: z.string().min(1),
  /** Image for the install step (has network via the egress proxy only). */
  installImage: z.string().min(1),
  /** Image for the run step (no network at all). */
  runImage: z.string().min(1),
  /** Shell commands run, in order, in the copied source. Empty for a static site. */
  install: z.array(z.string().min(1)).default([]),
  /** The command that serves the app; it must listen on 0.0.0.0:`port`. */
  start: z.string().min(1),
  port: z.number().int().min(1024).max(65535),
  healthPath: z.string().startsWith("/").default("/"),
  /** Extra environment for the run step (no secrets: the sandbox has none to give). */
  env: z.record(z.string(), z.string()).default({}),
});
export type RunPlan = z.infer<typeof RunPlan>;

/** Images the sandbox will run; nothing else is pulled or started. */
export const IMAGE_ALLOWLIST: readonly string[] = [
  "node:22-alpine",
  "python:3.12-alpine",
  "python:3.12-slim",
  "alpine/socat:latest",
];

export function assertImageAllowed(image: string): void {
  if (!IMAGE_ALLOWLIST.includes(image))
    throw new Error(`sandbox: image ${image} is not allowlisted`);
}

export type Detection = { runnable: true; plan: RunPlan } | { runnable: false; reason: string };

const exists = async (dir: string, name: string) =>
  readdir(dir).then(
    (names) => names.includes(name),
    () => false,
  );

const NODE = "node:22-alpine";
const PYTHON = "python:3.12-alpine";

/**
 * Decide, from the files alone (nothing is executed), whether and how a repository can be
 * booted. A repository that is a library, CLI or native app is "not runnable" with a reason the
 * run log keeps.
 */
export async function detectPlan(dir: string): Promise<Detection> {
  const static8000 = (stack: string): Detection => ({
    runnable: true,
    plan: RunPlan.parse({
      stack,
      installImage: PYTHON,
      runImage: PYTHON,
      start: "python3 -m http.server 8000 --bind 0.0.0.0",
      port: 8000,
    }),
  });
  if (await exists(dir, "package.json")) {
    let manifest: {
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    try {
      manifest = JSON.parse(await readFile(join(dir, "package.json"), "utf8"));
    } catch {
      return { runnable: false, reason: "package.json is not valid JSON" };
    }
    const deps = { ...manifest.dependencies, ...manifest.devDependencies };
    if ("@11ty/eleventy" in deps) {
      return {
        runnable: true,
        plan: RunPlan.parse({
          stack: "node-eleventy",
          installImage: NODE,
          runImage: NODE,
          install: ["npm install --no-audit --no-fund"],
          start: "npx @11ty/eleventy --serve --port=8080",
          port: 8080,
        }),
      };
    }
    const start = manifest.scripts?.start ?? manifest.scripts?.dev;
    if (start) {
      return {
        runnable: true,
        plan: RunPlan.parse({
          stack: "node-app",
          installImage: NODE,
          runImage: NODE,
          install: ["npm install --no-audit --no-fund"],
          start: manifest.scripts?.start ? "npm start" : "npm run dev",
          port: 3000,
          env: { PORT: "3000", HOST: "0.0.0.0" },
        }),
      };
    }
    return {
      runnable: false,
      reason: "package.json has no start or dev script (a library, not an app)",
    };
  }
  if (await exists(dir, "index.html")) return static8000("static-html");
  if (await exists(dir, "requirements.txt")) {
    return {
      runnable: false,
      reason: "a Python project with no known web entry point; add a run hint to boot it",
    };
  }
  return {
    runnable: false,
    reason: "no web entry point found (no index.html, no package.json start script)",
  };
}
