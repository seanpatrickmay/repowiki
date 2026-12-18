// Install-time egress, the only network a sandboxed install gets: an HTTP(S) proxy that tunnels
// to package registries and nothing else. It runs in its own hardened container (see run.ts), on
// the install network, with the only route out. Self-contained on purpose: this file is mounted
// into a bare node image and run by type stripping, so it imports only `node:` modules.
import { lookup } from "node:dns/promises";
import { createServer, request as httpRequest, type IncomingMessage, type Server } from "node:http";
import { connect, isIP, type Socket } from "node:net";

/** Registries an install may reach (ADR-0024). Exact hosts or `*.suffix`. */
export const REGISTRY_ALLOWLIST: readonly string[] = [
  "registry.npmjs.org",
  "registry.yarnpkg.com",
  "pypi.org",
  "files.pythonhosted.org",
  "crates.io",
  "static.crates.io",
  "index.crates.io",
  "proxy.golang.org",
  "rubygems.org",
  "index.rubygems.org",
];

export function hostAllowed(host: string, allow: readonly string[]): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  return allow.some((entry) =>
    entry.startsWith("*.") ? name.endsWith(entry.slice(1)) : name === entry,
  );
}

/** Loopback, private, link-local (the cloud metadata IP 169.254.169.254), CGNAT, multicast, reserved. */
export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) {
    const [a = 0, b = 0] = address.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 192 && b === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (isIP(address) === 6) {
    const lower = address.toLowerCase();
    if (lower === "::" || lower === "::1") return false;
    if (/^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith("ff")) return false;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped?.[1]) return isPublicAddress(mapped[1]);
    return true;
  }
  return false;
}

export interface ProxyOptions {
  allow: readonly string[];
  /** Resolve a hostname to the address to connect to; tests substitute one. */
  resolve?: (host: string) => Promise<string>;
  /** Allow loopback targets (tests only). */
  allowLoopback?: boolean;
  log?: (line: string) => void;
}

async function resolveTarget(host: string, options: ProxyOptions): Promise<string | null> {
  if (!hostAllowed(host, options.allow)) return null;
  const address = options.resolve
    ? await options.resolve(host)
    : (await lookup(host, { family: 4 })).address;
  if (!options.allowLoopback && !isPublicAddress(address)) return null;
  return address;
}

function refuse(socket: Socket, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}

/** Start the proxy; resolves with the server. Plain-HTTP requests and CONNECT tunnels are both filtered. */
export function startEgressProxy(port: number, host: string, options: ProxyOptions) {
  const log = options.log ?? (() => {});
  const server = createServer((req: IncomingMessage, res) => {
    void (async () => {
      let url: URL;
      try {
        url = new URL(req.url ?? "");
      } catch {
        res.writeHead(400).end();
        return;
      }
      const address = await resolveTarget(url.hostname, options).catch(() => null);
      if (address === null || url.protocol !== "http:") {
        log(`deny http ${url.hostname}`);
        res.writeHead(403).end("blocked by sandbox egress policy\n");
        return;
      }
      log(`allow http ${url.hostname}`);
      const upstream = httpRequest(
        {
          host: address,
          port: url.port || 80,
          path: url.pathname + url.search,
          method: req.method,
          headers: { ...req.headers, host: url.host },
        },
        (reply) => {
          res.writeHead(reply.statusCode ?? 502, reply.headers);
          reply.pipe(res);
        },
      );
      upstream.on("error", () => res.writeHead(502).end());
      req.pipe(upstream);
    })();
  });
  server.on("connect", (req, clientSocket: Socket, head) => {
    void (async () => {
      const [name = "", portText = "443"] = (req.url ?? "").split(":");
      const targetPort = Number(portText);
      const address = await resolveTarget(name, options).catch(() => null);
      if (address === null || targetPort !== 443) {
        log(`deny connect ${name}:${portText}`);
        refuse(clientSocket, "403 Forbidden");
        return;
      }
      log(`allow connect ${name}`);
      const upstream = connect(targetPort, address, () => {
        clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        upstream.write(head);
        upstream.pipe(clientSocket);
        clientSocket.pipe(upstream);
      });
      upstream.on("error", () => refuse(clientSocket, "502 Bad Gateway"));
      clientSocket.on("error", () => upstream.destroy());
    })();
  });
  return new Promise<Server>((resolve) => {
    server.listen(port, host, () => resolve(server));
  });
}

// Run as the proxy container's entrypoint: `node egress-proxy.ts` with SANDBOX_PROXY_PORT set.
if (process.argv[1]?.endsWith("egress-proxy.ts") && process.env.SANDBOX_PROXY_PORT) {
  const extra = (process.env.SANDBOX_PROXY_ALLOW ?? "").split(",").filter(Boolean);
  await startEgressProxy(Number(process.env.SANDBOX_PROXY_PORT), "0.0.0.0", {
    allow: extra.length > 0 ? extra : REGISTRY_ALLOWLIST,
    log: (line) => console.log(line),
  });
}
