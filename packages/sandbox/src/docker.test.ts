import { describe, expect, it } from "vitest";
import {
  assertSafeArgs,
  type ContainerSpec,
  dockerClientEnv,
  hardenedRunArgs,
  SANDBOX_LABEL,
} from "./docker.ts";

const spec: ContainerSpec = {
  name: "rw-test-app",
  image: "node:22-alpine",
  network: "rw-test-run",
  env: { PORT: "8000" },
  volumes: [{ source: "rw-test-work", target: "/work" }],
  limits: { memory: "256m", cpus: "1", pids: 100 },
  command: ["sh", "-c", "true"],
  runId: "test",
};

describe("hardenedRunArgs", () => {
  const args = hardenedRunArgs(spec);
  const has = (...flag: string[]) =>
    args.some((_, i) => flag.every((part, j) => args[i + j] === part));

  it("drops every capability, forbids privilege escalation and runs non-root", () => {
    expect(has("--cap-drop", "ALL")).toBe(true);
    expect(has("--security-opt", "no-new-privileges")).toBe(true);
    expect(has("--user", "1000:1000")).toBe(true);
  });

  it("makes the root filesystem read-only with a small tmpfs /tmp", () => {
    expect(args).toContain("--read-only");
    expect(args.some((a) => a.startsWith("/tmp:rw,nosuid,nodev,size="))).toBe(true);
  });

  it("caps pids, memory (without swap) and cpus", () => {
    expect(has("--pids-limit", "100")).toBe(true);
    expect(has("--memory", "256m")).toBe(true);
    expect(has("--memory-swap", "256m")).toBe(true);
    expect(has("--cpus", "1")).toBe(true);
  });

  it("gives the container only the env it is handed, labels it, and mounts only named volumes", () => {
    expect(args.filter((a) => a === "--env")).toHaveLength(1);
    expect(has("--env", "PORT=8000")).toBe(true);
    expect(has("--label", `${SANDBOX_LABEL}=test`)).toBe(true);
    const mounts = args.filter((_, i) => args[i - 1] === "--mount");
    expect(mounts).toEqual(["type=volume,source=rw-test-work,target=/work"]);
    expect(args.join(" ")).not.toContain("docker.sock");
  });

  it("refuses unsafe names, images, env names and mount targets", () => {
    expect(() => hardenedRunArgs({ ...spec, name: "bad name; rm" })).toThrow();
    expect(() => hardenedRunArgs({ ...spec, image: "node --privileged" })).toThrow();
    expect(() => hardenedRunArgs({ ...spec, env: { "A=B": "1" } })).toThrow();
    expect(() =>
      hardenedRunArgs({ ...spec, volumes: [{ source: "v", target: "/work,source=/" }] }),
    ).toThrow();
  });
});

describe("assertSafeArgs", () => {
  it.each([
    [["run", "--privileged", "x"]],
    [["run", "--cap-add", "SYS_ADMIN", "x"]],
    [["run", "--network", "host", "x"]],
    [["run", "--pid=host", "x"]],
    [["run", "--device", "/dev/kmsg", "x"]],
    [["run", "-v", "/var/run/docker.sock:/var/run/docker.sock", "x"]],
    [["run", "--mount", "type=bind,source=/,target=/host", "x"]],
    [["run", "--security-opt", "seccomp=unconfined", "x"]],
    [["run", "--env-file", ".env", "x"]],
  ])("rejects %j", (args) => {
    expect(() => assertSafeArgs(args)).toThrow(/sandbox/);
  });
});

describe("dockerClientEnv", () => {
  it("passes what finds the daemon and nothing else, so no host secret reaches a child", () => {
    const env = dockerClientEnv({
      PATH: "/usr/bin",
      HOME: "/home/x",
      DOCKER_HOST: "unix:///sock",
      ANTHROPIC_API_KEY: "sk-live",
      REPOWIKI_CANARY: "canary",
      DATABASE_URL: "postgres://secret",
    });
    expect(Object.keys(env).sort()).toEqual(["DOCKER_HOST", "HOME", "PATH"]);
  });
});
