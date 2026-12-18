import { execFile } from "node:child_process";

/** Every container the sandbox starts carries this label, so a sweep can find strays. */
export const SANDBOX_LABEL = "repowiki.sandbox";

/** What a container may be given. There is no field for a socket, a device, a capability or the host's namespaces. */
export interface ContainerSpec {
  name: string;
  image: string;
  /** Docker network to join; callers pass an `--internal` one, or a bridge only for the egress proxy and relay. */
  network: string;
  /** The only environment the container sees. Nothing is inherited from the host. */
  env: Record<string, string>;
  /** Named tmpfs volumes mounted read-write. There is no host bind mount: source goes in by `tar` on stdin. */
  volumes: { source: string; target: string }[];
  limits: { memory: string; cpus: string; pids: number };
  command: string[];
  /** Run id the container belongs to (the label value). */
  runId: string;
  /** Host loopback port mapping, `127.0.0.1:0:<containerPort>`; only the relay uses it. */
  publishLoopback?: number;
  detach?: boolean;
  /** Keep stdin open (the source archive is piped in). */
  interactive?: boolean;
  workdir?: string;
  /** `uid:gid`; defaults to the unprivileged 1000:1000. */
  user?: string;
}

const SAFE_NAME = /^[a-z0-9][a-z0-9_.-]{0,62}$/;
const SAFE_MOUNT_PATH = /^\/[A-Za-z0-9_./-]*$/;
const SAFE_IMAGE = /^[a-z0-9][a-z0-9_./:@-]*$/;

/** Flags that would undo the isolation. `assertSafeArgs` refuses an argument list that has one. */
const FORBIDDEN = [
  "--privileged",
  "--cap-add",
  "--device",
  "--pid=host",
  "--network=host",
  "--net=host",
  "--ipc=host",
  "--uts=host",
  "--userns=host",
  "--security-opt=seccomp=unconfined",
  "--security-opt=apparmor=unconfined",
  "docker.sock",
  "--env-file",
  "--volumes-from",
];

export function assertSafeArgs(args: readonly string[]): void {
  const joined = args.join(" ");
  for (const flag of FORBIDDEN) {
    if (joined.includes(flag)) throw new Error(`sandbox: refusing docker argument "${flag}"`);
  }
  for (let i = 0; i < args.length; i += 1) {
    const next = args[i + 1];
    if (["--network", "--net", "--pid", "--ipc", "--uts", "--userns"].includes(args[i] ?? "")) {
      if (next === "host") throw new Error(`sandbox: refusing "${args[i]} host"`);
    }
    if (args[i] === "--security-opt" && /unconfined/.test(next ?? "")) {
      throw new Error("sandbox: refusing an unconfined security profile");
    }
    if (args[i] === "-v" || args[i] === "--volume") {
      throw new Error("sandbox: use --mount, which names its type, never -v");
    }
    if (args[i] === "--mount" && !(next ?? "").startsWith("type=volume,")) {
      throw new Error("sandbox: only named volumes may be mounted, never a host path");
    }
  }
}

/** The `docker run` argument list for a hardened container. Pure, so tests read it. */
export function hardenedRunArgs(spec: ContainerSpec): string[] {
  if (!SAFE_NAME.test(spec.name)) throw new Error(`sandbox: unsafe container name ${spec.name}`);
  if (!SAFE_IMAGE.test(spec.image)) throw new Error(`sandbox: unsafe image ${spec.image}`);
  const args = ["run", "--init"];
  args.push(spec.detach ? "--detach" : "--rm");
  if (spec.interactive) args.push("--interactive");
  args.push(
    "--name",
    spec.name,
    "--label",
    `${SANDBOX_LABEL}=${spec.runId}`,
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=64m",
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--pids-limit",
    String(spec.limits.pids),
    "--memory",
    spec.limits.memory,
    "--memory-swap",
    spec.limits.memory,
    "--cpus",
    spec.limits.cpus,
    "--ulimit",
    "nofile=4096:4096",
    "--user",
    spec.user ?? "1000:1000",
    "--network",
    spec.network,
  );
  if (spec.workdir) args.push("--workdir", spec.workdir);
  if (spec.publishLoopback !== undefined) {
    args.push("--publish", `127.0.0.1::${spec.publishLoopback}`);
  }
  for (const [key, value] of Object.entries(spec.env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`sandbox: bad env name ${key}`);
    args.push("--env", `${key}=${value}`);
  }
  for (const volume of spec.volumes) {
    if (!SAFE_NAME.test(volume.source) || !SAFE_MOUNT_PATH.test(volume.target)) {
      throw new Error(`sandbox: unsafe volume ${volume.source} -> ${volume.target}`);
    }
    args.push("--mount", `type=volume,source=${volume.source},target=${volume.target}`);
  }
  args.push(spec.image, ...spec.command);
  assertSafeArgs(args);
  return args;
}

/**
 * The environment the docker *client* runs with: enough to find the daemon, nothing else. A
 * canary in the host environment, or a real API key, never reaches a child process by accident.
 */
export function dockerClientEnv(host: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const keep = ["PATH", "HOME", "DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "TMPDIR"];
  const env: NodeJS.ProcessEnv = {};
  for (const key of keep) {
    const value = host[key];
    if (value !== undefined) env[key] = value;
  }
  return env;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number;
  timedOut: boolean;
}

/** The only door to the docker CLI. Tests substitute a fake. */
export interface DockerCli {
  exec(args: string[], options?: { timeoutMs?: number; input?: Uint8Array }): Promise<ExecResult>;
}

export function dockerCli(hostEnv: NodeJS.ProcessEnv = process.env): DockerCli {
  return {
    exec(args, options = {}) {
      assertSafeArgs(args);
      return new Promise((resolve) => {
        const child = execFile(
          "docker",
          args,
          {
            env: dockerClientEnv(hostEnv),
            timeout: options.timeoutMs,
            killSignal: "SIGKILL",
            maxBuffer: 8 * 1024 * 1024,
          },
          (error, stdout, stderr) => {
            const failure = error as (NodeJS.ErrnoException & { killed?: boolean }) | null;
            resolve({
              stdout: String(stdout),
              stderr: String(stderr),
              code: failure === null ? 0 : typeof failure.code === "number" ? failure.code : 1,
              timedOut: failure?.killed === true,
            });
          },
        );
        if (options.input !== undefined) child.stdin?.end(options.input);
      });
    },
  };
}

export async function dockerAvailable(cli: DockerCli = dockerCli()): Promise<boolean> {
  const result = await cli.exec(["version", "--format", "{{.Server.Version}}"], {
    timeoutMs: 8000,
  });
  return result.code === 0 && result.stdout.trim() !== "";
}
