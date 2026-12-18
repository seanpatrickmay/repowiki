// STRIDE mitigations from ADR-0024 as tests, against a real Docker daemon. They are skipped when
// none answers. They never touch the network beyond the daemon; the registry check is opt-in
// (REPOWIKI_SANDBOX_LIVE=1) because it needs the internet.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type ContainerSpec,
  dockerAvailable,
  dockerCli,
  hardenedRunArgs,
  SANDBOX_LABEL,
} from "./docker.ts";
import { RunPlan } from "./plan.ts";
import { NotRunnable, runOnce, startSandbox } from "./run.ts";

const cli = dockerCli();
const available = await dockerAvailable(cli);
const CANARY = "repowiki-canary-9f3a";
process.env.REPOWIKI_CANARY_SECRET = CANARY;
const run = `t${Date.now().toString(36)}`;
const IMAGE = "python:3.12-alpine";

let seq = 0;
const spec = (command: string[], over: Partial<ContainerSpec> = {}): ContainerSpec => ({
  name: `rw-${run}-${seq++}`,
  image: IMAGE,
  network: `rw-${run}-net`,
  env: {},
  volumes: [],
  limits: { memory: "128m", cpus: "0.5", pids: 32 },
  command,
  runId: run,
  ...over,
});
const py = (code: string, over: Partial<ContainerSpec> = {}) => spec(["python3", "-c", code], over);

async function leftovers(): Promise<string[]> {
  const out: string[] = [];
  for (const [kind, args] of [
    ["container", ["ps", "-aq", "--filter", `label=${SANDBOX_LABEL}`]],
    ["volume", ["volume", "ls", "-q", "--filter", `label=${SANDBOX_LABEL}`]],
    ["network", ["network", "ls", "-q", "--filter", `label=${SANDBOX_LABEL}`]],
  ] as const) {
    const result = await cli.exec([...args], { timeoutMs: 20_000 });
    for (const line of result.stdout.split("\n").filter(Boolean)) out.push(`${kind}:${line}`);
  }
  return out;
}

describe.skipIf(!available)("sandbox isolation (docker)", () => {
  beforeAll(async () => {
    await cli.exec([
      "network",
      "create",
      "--internal",
      "--label",
      `${SANDBOX_LABEL}=${run}`,
      `rw-${run}-net`,
    ]);
  }, 60_000);
  afterAll(async () => {
    await cli.exec(["network", "rm", `rw-${run}-net`]);
  }, 60_000);

  it("does not see the host environment (env and /proc/1/environ)", async () => {
    const env = await runOnce(
      cli,
      spec(["sh", "-c", "env; cat /proc/1/environ | tr '\\0' '\\n'"], { env: { PORT: "1" } }),
      60_000,
    );
    expect(env.code).toBe(0);
    expect(env.stdout).toContain("PORT=1");
    expect(env.stdout).not.toContain(CANARY);
    expect(env.stdout).not.toContain("REPOWIKI_CANARY_SECRET");
    expect(env.stdout).not.toContain("ANTHROPIC_API_KEY");
  }, 90_000);

  it("runs unprivileged: uid 1000, no capabilities, read-only root, no docker socket", async () => {
    const result = await runOnce(
      cli,
      spec([
        "sh",
        "-c",
        "id -u; grep CapEff /proc/self/status; touch /rootfile 2>&1 | head -1; touch /tmp/ok && echo tmp-writable; ls /var/run | grep -c dock; echo end",
      ]),
      60_000,
    );
    expect(result.stdout).toContain("1000");
    expect(result.stdout).toMatch(/CapEff:\s+0000000000000000/);
    expect(result.stdout).toMatch(/Read-only file system/);
    expect(result.stdout).toContain("tmp-writable");
    expect(result.stdout).toMatch(/^0$/m);
  }, 90_000);

  it("cannot reach the cloud metadata IP or the internet at runtime", async () => {
    const probe = (host: string, port: number) =>
      py(
        `import socket\ntry:\n  socket.create_connection(("${host}", ${port}), timeout=3)\n  print("CONNECTED")\nexcept Exception as e:\n  print("BLOCKED", type(e).__name__)`,
      );
    const metadata = await runOnce(cli, probe("169.254.169.254", 80), 60_000);
    const internet = await runOnce(cli, probe("1.1.1.1", 443), 60_000);
    expect(metadata.stdout).toContain("BLOCKED");
    expect(metadata.stdout).not.toContain("CONNECTED");
    expect(internet.stdout).toContain("BLOCKED");
    expect(internet.stdout).not.toContain("CONNECTED");
  }, 120_000);

  it("is killed on timeout and leaves no container behind", async () => {
    const started = Date.now();
    const container = spec(["sleep", "300"]);
    const result = await runOnce(cli, container, 4000);
    expect(result.timedOut).toBe(true);
    expect(Date.now() - started).toBeLessThan(40_000);
    const listed = await cli.exec(["ps", "-aq", "--filter", `name=${container.name}`]);
    expect(listed.stdout.trim()).toBe("");
  }, 90_000);

  it("caps the number of processes (pids limit)", async () => {
    const result = await runOnce(
      cli,
      py(
        'import os, time\nkids = 0\nfor _ in range(200):\n  try:\n    if os.fork() == 0:\n      time.sleep(5); os._exit(0)\n    kids += 1\n  except OSError:\n    break\nprint("FORKED", kids)',
        { limits: { memory: "128m", cpus: "0.5", pids: 20 } },
      ),
      60_000,
    );
    const forked = Number(/FORKED (\d+)/.exec(result.stdout)?.[1]);
    expect(forked).toBeGreaterThan(0);
    expect(forked).toBeLessThan(20);
  }, 90_000);

  it("refuses an image that is not allowlisted before starting anything", async () => {
    await expect(runOnce(cli, spec(["true"], { image: "ubuntu:latest" }), 5000)).rejects.toThrow(
      /allowlisted/,
    );
  });

  it("builds argument lists that never mount the host or the docker socket", () => {
    const args = hardenedRunArgs(spec(["true"])).join(" ");
    expect(args).not.toMatch(/docker\.sock|type=bind|--privileged/);
  });
});

describe.skipIf(!available)("a whole sandbox run (docker)", () => {
  const plan = (over: Partial<RunPlan> = {}) =>
    RunPlan.parse({
      stack: "static-html",
      installImage: IMAGE,
      runImage: IMAGE,
      start: "python3 -m http.server 8000 --bind 0.0.0.0",
      port: 8000,
      ...over,
    });
  let src: string;
  beforeAll(async () => {
    src = await mkdtemp(join(tmpdir(), "repowiki-sandbox-src-"));
    await writeFile(join(src, "index.html"), "<title>Static</title><h1>Hello sandbox</h1>");
  });
  afterAll(async () => {
    await rm(src, { recursive: true, force: true });
  });

  it("boots a static site, serves it on loopback, and cleans up completely", async () => {
    const sandbox = await startSandbox(plan(), src, {});
    try {
      expect(sandbox.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const page = await (await fetch(sandbox.url)).text();
      expect(page).toContain("Hello sandbox");
    } finally {
      await sandbox.stop();
    }
    expect(await leftoversFor(sandbox.runId)).toEqual([]);
  }, 180_000);

  it("kills an install that runs past its timeout and reports not-runnable", async () => {
    const started = Date.now();
    const failure = await startSandbox(plan({ install: ["sleep 120"] }), src, {
      limits: { installTimeoutMs: 5000 },
    }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NotRunnable);
    expect((failure as NotRunnable).step).toBe("install");
    expect((failure as NotRunnable).message).toMatch(/exceeded/);
    expect(Date.now() - started).toBeLessThan(90_000);
    expect(await leftovers()).toEqual([]);
  }, 180_000);

  it("reports a failing install with its reason, and cleans up", async () => {
    const failure = await startSandbox(plan({ install: ["echo boom >&2; exit 3"] }), src, {}).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(NotRunnable);
    expect((failure as NotRunnable).message).toContain("boom");
    expect(await leftovers()).toEqual([]);
  }, 180_000);

  it("reports an app that dies at startup, with its output", async () => {
    const failure = await startSandbox(
      plan({ start: "sh -c 'echo cannot-start; exit 1'" }),
      src,
      {},
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NotRunnable);
    expect((failure as NotRunnable).step).toBe("boot");
    expect((failure as NotRunnable).message).toContain("cannot-start");
    expect(await leftovers()).toEqual([]);
  }, 180_000);

  it("gives the install step only the proxy: other hosts are refused, direct routes do not exist", async () => {
    // Installs reach the network only through the allowlist proxy, so a host that is not a
    // registry gets 403 from it and a direct connection has no route at all.
    const failure = await startSandbox(
      plan({
        install: [
          `python3 -c '${[
            "import socket, urllib.request, os",
            'opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": os.environ["HTTP_PROXY"]}))',
            "try:",
            '  opener.open("http://example.com/", timeout=8); print("REACHED")',
            "except Exception as e:",
            '  print("DENIED", getattr(e, "code", type(e).__name__))',
            "try:",
            '  socket.create_connection(("1.1.1.1", 443), timeout=3); print("DIRECT-CONNECTED")',
            "except Exception:",
            '  print("NO-DIRECT-ROUTE")',
          ].join("\n")}'`,
          "false",
        ],
      }),
      src,
      {},
    ).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(NotRunnable);
    const message = (failure as NotRunnable).message;
    // `tail` joins the last lines of the install output
    expect(message).toContain("DENIED 403");
    expect(message).toContain("NO-DIRECT-ROUTE");
    expect(message).not.toContain("REACHED");
    expect(message).not.toContain("DIRECT-CONNECTED");
  }, 180_000);

  it.skipIf(process.env.REPOWIKI_SANDBOX_LIVE !== "1")(
    "LIVE: an install reaches the npm registry through the proxy and no other host",
    async () => {
      const ok = await startSandbox(
        plan({ installImage: "node:22-alpine", install: ["npm view left-pad version"] }),
        src,
        {},
      ).catch((error: unknown) => error);
      expect(ok).not.toBeInstanceOf(NotRunnable);
      if (!(ok instanceof Error)) await (ok as { stop(): Promise<void> }).stop();
      const blocked = await startSandbox(
        plan({
          installImage: "node:22-alpine",
          install: ["npm view left-pad version --registry=https://example.com/ --fetch-retries=0"],
        }),
        src,
        {},
      ).catch((error: unknown) => error);
      expect(blocked).toBeInstanceOf(NotRunnable);
    },
    300_000,
  );
});

async function leftoversFor(runId: string): Promise<string[]> {
  const out: string[] = [];
  for (const args of [
    ["ps", "-aq", "--filter", `label=${SANDBOX_LABEL}=${runId}`],
    ["volume", "ls", "-q", "--filter", `label=${SANDBOX_LABEL}=${runId}`],
    ["network", "ls", "-q", "--filter", `label=${SANDBOX_LABEL}=${runId}`],
  ]) {
    const result = await cli.exec(args, { timeoutMs: 20_000 });
    out.push(...result.stdout.split("\n").filter(Boolean));
  }
  return out;
}
