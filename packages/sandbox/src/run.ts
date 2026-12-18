import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  type ContainerSpec,
  type DockerCli,
  dockerCli,
  hardenedRunArgs,
  SANDBOX_LABEL,
} from "./docker.ts";
import { assertImageAllowed, type RunPlan } from "./plan.ts";

const PROXY_PORT = 3128;
const RELAY_PORT = 8080;
const HOME = "/work/.home";

export interface SandboxLimits {
  installTimeoutMs: number;
  bootTimeoutMs: number;
  /** The app is killed this long after it started, however the capture is going. */
  maxLifetimeMs: number;
  installMemory: string;
  runMemory: string;
  installPids: number;
  runPids: number;
  workSizeMb: number;
}

export const DEFAULT_LIMITS: SandboxLimits = {
  installTimeoutMs: 240_000,
  bootTimeoutMs: 90_000,
  maxLifetimeMs: 300_000,
  installMemory: "1g",
  runMemory: "768m",
  installPids: 512,
  runPids: 256,
  workSizeMb: 768,
};

/** Why a boot did not happen; the run log and the wiki's "not runnable" note carry `reason`. */
export class NotRunnable extends Error {
  readonly step: "install" | "boot";
  constructor(step: "install" | "boot", reason: string) {
    super(reason);
    this.name = "NotRunnable";
    this.step = step;
  }
}

export interface Sandbox {
  runId: string;
  /** `http://127.0.0.1:<port>` on the host, relayed to the app on the isolated network. */
  url: string;
  logs(): Promise<string>;
  stop(): Promise<void>;
}

export interface OnceResult {
  code: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

/** One-shot hardened container with a hard timeout; it is removed whatever happens. */
export async function runOnce(
  cli: DockerCli,
  spec: ContainerSpec,
  timeoutMs: number,
  input?: Uint8Array,
): Promise<OnceResult> {
  assertImageAllowed(spec.image);
  try {
    const result = await cli.exec(hardenedRunArgs({ ...spec, detach: false }), {
      timeoutMs,
      input,
    });
    return result;
  } finally {
    await cli.exec(["rm", "-f", spec.name], { timeoutMs: 20_000 });
  }
}

const newId = () => randomBytes(4).toString("hex");

/**
 * Boot a repository in isolation and return its URL. Steps: copy the source into a tmpfs volume;
 * install on a network whose only exit is the registry allowlist proxy; then run with no route
 * anywhere (an `--internal` network), reachable from the host through a loopback relay.
 */
export async function startSandbox(
  plan: RunPlan,
  sourceDir: string,
  options: {
    cli?: DockerCli;
    limits?: Partial<SandboxLimits>;
    proxyScript?: string;
    log?: (line: string) => void;
  },
): Promise<Sandbox> {
  const cli = options.cli ?? dockerCli();
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const log = options.log ?? (() => {});
  const runId = newId();
  const prefix = `rw-${runId}`;
  const volume = `${prefix}-work`;
  const installNet = `${prefix}-install`;
  const runNet = `${prefix}-run`;
  const names = {
    holder: `${prefix}-holder`,
    load: `${prefix}-load`,
    proxy: `${prefix}-proxy`,
    install: `${prefix}-install-c`,
    app: `${prefix}-app`,
    relay: `${prefix}-relay`,
  };
  assertImageAllowed(plan.installImage);
  assertImageAllowed(plan.runImage);

  const cleanup = async () => {
    for (const name of Object.values(names))
      await cli.exec(["rm", "-f", name], { timeoutMs: 20_000 });
    for (const net of [installNet, runNet])
      await cli.exec(["network", "rm", net], { timeoutMs: 20_000 });
    await cli.exec(["volume", "rm", "-f", volume], { timeoutMs: 20_000 });
  };

  try {
    await mustExec(cli, [
      "volume",
      "create",
      "--driver",
      "local",
      "--opt",
      "type=tmpfs",
      "--opt",
      "device=tmpfs",
      "--opt",
      `o=size=${limits.workSizeMb}m,uid=1000,gid=1000,mode=0755`,
      "--label",
      `${SANDBOX_LABEL}=${runId}`,
      volume,
    ]);
    for (const net of [installNet, runNet]) {
      await mustExec(cli, [
        "network",
        "create",
        "--internal",
        "--label",
        `${SANDBOX_LABEL}=${runId}`,
        net,
      ]);
    }

    // A tmpfs volume only exists while some container has it mounted; the holder keeps it alive.
    await mustExec(
      cli,
      hardenedRunArgs({
        name: names.holder,
        image: "python:3.12-alpine",
        runId,
        detach: true,
        network: "none",
        env: {},
        volumes: [{ source: volume, target: "/work" }],
        limits: { memory: "16m", cpus: "0.1", pids: 8 },
        command: ["sleep", String(Math.ceil(limits.maxLifetimeMs / 1000) + 600)],
      }),
    );
    log("load: streaming the source (without .git) into the tmpfs volume");
    const loaded = await runOnce(
      cli,
      {
        name: names.load,
        image: "python:3.12-alpine",
        runId,
        network: "none",
        interactive: true,
        env: {},
        volumes: [{ source: volume, target: "/work" }],
        limits: { memory: "128m", cpus: "0.5", pids: 32 },
        command: ["sh", "-c", "mkdir -p /work/app /work/.home && tar -xf - -C /work/app"],
      },
      120_000,
      await tarSource(sourceDir),
    );
    if (loaded.code !== 0)
      throw new Error(`sandbox: loading the source failed: ${tail(loaded.stderr)}`);
    const installScript = ["cd /work/app", ...plan.install].join(" && ");
    const needsNetwork = plan.install.length > 0;

    if (needsNetwork) {
      const proxyPath =
        options.proxyScript ?? new URL("./egress-proxy.ts", import.meta.url).pathname;
      const proxySource = (await readFile(proxyPath)).toString("base64");
      log("install: starting the registry allowlist proxy");
      await mustExec(
        cli,
        hardenedRunArgs({
          name: names.proxy,
          image: "node:22-alpine",
          network: "bridge",
          runId,
          detach: true,
          env: { SANDBOX_PROXY_PORT: String(PROXY_PORT), SANDBOX_PROXY_SRC: proxySource },
          volumes: [],
          limits: { memory: "128m", cpus: "0.5", pids: 64 },
          command: [
            "sh",
            "-c",
            'echo "$SANDBOX_PROXY_SRC" | base64 -d > /tmp/egress-proxy.ts && exec node /tmp/egress-proxy.ts',
          ],
        }),
      );
      await mustExec(cli, ["network", "connect", installNet, names.proxy]);
    }

    const proxyUrl = `http://${names.proxy}:${PROXY_PORT}`;
    const proxyEnv: Record<string, string> = needsNetwork
      ? {
          HTTP_PROXY: proxyUrl,
          HTTPS_PROXY: proxyUrl,
          http_proxy: proxyUrl,
          https_proxy: proxyUrl,
          NO_PROXY: "localhost,127.0.0.1",
        }
      : {};
    log(
      `install: ${plan.install.length === 0 ? "copy only (no network)" : plan.install.join(" && ")}`,
    );
    const installed = await runOnce(
      cli,
      {
        name: names.install,
        image: plan.installImage,
        runId,
        network: needsNetwork ? installNet : "none",
        env: {
          HOME,
          CI: "1",
          npm_config_cache: "/work/.home/.npm",
          PIP_CACHE_DIR: "/work/.home/.pip",
          PIP_DISABLE_PIP_VERSION_CHECK: "1",
          ...proxyEnv,
        },
        volumes: [{ source: volume, target: "/work" }],
        limits: { memory: limits.installMemory, cpus: "1.5", pids: limits.installPids },
        command: ["sh", "-c", installScript],
      },
      limits.installTimeoutMs,
    );
    if (installed.timedOut)
      throw new NotRunnable(
        "install",
        `install exceeded ${limits.installTimeoutMs / 1000}s and was killed`,
      );
    if (installed.code !== 0) {
      throw new NotRunnable(
        "install",
        `install failed (exit ${installed.code}): ${tail(`${installed.stdout}\n${installed.stderr}`)}`,
      );
    }
    // The proxy is the only route out; once the install is done it goes away.
    await cli.exec(["rm", "-f", names.proxy], { timeoutMs: 20_000 });
    await cli.exec(["network", "rm", installNet], { timeoutMs: 20_000 });

    log("boot: starting the app with no network route");
    await mustExec(
      cli,
      hardenedRunArgs({
        name: names.app,
        image: plan.runImage,
        runId,
        detach: true,
        network: runNet,
        workdir: "/work/app",
        env: { HOME, PORT: String(plan.port), HOST: "0.0.0.0", ...plan.env },
        volumes: [{ source: volume, target: "/work" }],
        limits: { memory: limits.runMemory, cpus: "1", pids: limits.runPids },
        command: ["sh", "-c", `cd /work/app && exec ${plan.start}`],
      }),
    );
    await mustExec(
      cli,
      hardenedRunArgs({
        name: names.relay,
        image: "alpine/socat:latest",
        runId,
        detach: true,
        network: "bridge",
        publishLoopback: RELAY_PORT,
        env: {},
        volumes: [],
        limits: { memory: "32m", cpus: "0.25", pids: 32 },
        command: [`TCP-LISTEN:${RELAY_PORT},fork,reuseaddr`, `TCP:${names.app}:${plan.port}`],
      }),
    );
    await mustExec(cli, ["network", "connect", runNet, names.relay]);
    const mapped = await mustExec(cli, ["port", names.relay, `${RELAY_PORT}/tcp`]);
    const hostPort = /127\.0\.0\.1:(\d+)/.exec(mapped)?.[1] ?? /:(\d+)\s*$/m.exec(mapped)?.[1];
    if (!hostPort) throw new Error(`sandbox: cannot read the relay port from "${mapped.trim()}"`);
    const url = `http://127.0.0.1:${hostPort}`;

    const deadline = Date.now() + limits.bootTimeoutMs;
    let ready = false;
    while (Date.now() < deadline && !ready) {
      const state = await cli.exec(["inspect", "-f", "{{.State.Running}}", names.app], {
        timeoutMs: 10_000,
      });
      if (state.stdout.trim() !== "true") {
        const out = await cli.exec(["logs", "--tail", "40", names.app], { timeoutMs: 10_000 });
        throw new NotRunnable(
          "boot",
          `the app exited at startup: ${tail(out.stdout + out.stderr)}`,
        );
      }
      ready = await responds(url + plan.healthPath);
      if (!ready) await new Promise((r) => setTimeout(r, 1000));
    }
    if (!ready)
      throw new NotRunnable(
        "boot",
        `no HTTP answer on port ${plan.port} within ${limits.bootTimeoutMs / 1000}s`,
      );

    // A hard cap on how long the app may live, whatever the capture does.
    const watchdog = setTimeout(() => void cleanup(), limits.maxLifetimeMs);
    watchdog.unref();
    return {
      runId,
      url,
      async logs() {
        const out = await cli.exec(["logs", "--tail", "200", names.app], { timeoutMs: 10_000 });
        return out.stdout + out.stderr;
      },
      async stop() {
        clearTimeout(watchdog);
        await cleanup();
      },
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function mustExec(cli: DockerCli, args: string[]): Promise<string> {
  const result = await cli.exec(args, { timeoutMs: 60_000 });
  if (result.code !== 0) throw new Error(`docker ${args[0]} failed: ${tail(result.stderr)}`);
  return result.stdout;
}

const tail = (text: string) => text.trim().split("\n").slice(-6).join(" | ").slice(0, 500);

async function responds(url: string): Promise<boolean> {
  try {
    const reply = await fetch(url, { signal: AbortSignal.timeout(4000), redirect: "manual" });
    await reply.arrayBuffer();
    return reply.status < 500;
  } catch {
    return false;
  }
}

/** The repository as a tar stream without `.git`; symlinks stay symlinks and AppleDouble files are not added. */
export function tarSource(dir: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(
      "tar",
      ["--exclude=.git", "-cf", "-", "-C", dir, "."],
      {
        encoding: "buffer",
        maxBuffer: 512 * 1024 * 1024,
        env: { PATH: process.env.PATH ?? "", COPYFILE_DISABLE: "1" },
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
}
