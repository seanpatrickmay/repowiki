import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  hostAllowed,
  isPublicAddress,
  REGISTRY_ALLOWLIST,
  startEgressProxy,
} from "./egress-proxy.ts";

describe("hostAllowed", () => {
  it("matches exact registry hosts and wildcard suffixes only", () => {
    expect(hostAllowed("registry.npmjs.org", REGISTRY_ALLOWLIST)).toBe(true);
    expect(hostAllowed("REGISTRY.NPMJS.ORG.", REGISTRY_ALLOWLIST)).toBe(true);
    expect(hostAllowed("evil-registry.npmjs.org.attacker.io", REGISTRY_ALLOWLIST)).toBe(false);
    expect(hostAllowed("example.com", REGISTRY_ALLOWLIST)).toBe(false);
    expect(hostAllowed("a.b.example.com", ["*.example.com"])).toBe(true);
    expect(hostAllowed("example.com", ["*.example.com"])).toBe(false);
  });
});

describe("isPublicAddress", () => {
  it.each([
    "169.254.169.254",
    "127.0.0.1",
    "10.0.0.5",
    "172.16.3.4",
    "192.168.1.1",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fe80::1",
    "fd00::1",
    "::ffff:169.254.169.254",
    "not-an-ip",
  ])("refuses %s", (address) => expect(isPublicAddress(address)).toBe(false));
  it.each(["104.16.0.1", "151.101.1.1", "2606:4700::1"])("accepts %s", (address) =>
    expect(isPublicAddress(address)).toBe(true),
  );
});

describe("the egress proxy", () => {
  const servers: Server[] = [];
  afterEach(() => {
    for (const server of servers.splice(0)) server.close();
  });
  const listen = (server: Server) =>
    new Promise<number>((resolve) => {
      servers.push(server);
      server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port));
    });

  async function proxy(options: Parameters<typeof startEgressProxy>[2]) {
    const server = await startEgressProxy(0, "127.0.0.1", options);
    servers.push(server);
    return (server.address() as AddressInfo).port;
  }

  /** Send a raw request to the proxy and return everything it answers. */
  const raw = (port: number, request: string) =>
    new Promise<string>((resolve) => {
      const socket = connect(port, "127.0.0.1", () => socket.write(request));
      let data = "";
      socket.on("data", (chunk) => {
        data += chunk;
      });
      socket.on("end", () => resolve(data));
    });
  const status = (reply: string) => Number(/HTTP\/1\.1 (\d+)/.exec(reply)?.[1]);
  const connectRequest = (target: string) =>
    `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;

  it("denies an absolute-URI request to a host that is not on the allowlist (403)", async () => {
    const port = await proxy({ allow: ["registry.npmjs.org"] });
    const reply = await raw(
      port,
      "GET http://example.com/ HTTP/1.1\r\nHost: example.com\r\nConnection: close\r\n\r\n",
    );
    expect(status(reply)).toBe(403);
  });

  it("denies CONNECT to a host that is not on the allowlist, and to non-443 ports", async () => {
    const port = await proxy({ allow: ["registry.npmjs.org"] });
    expect(status(await raw(port, connectRequest("example.com:443")))).toBe(403);
    expect(status(await raw(port, connectRequest("registry.npmjs.org:22")))).toBe(403);
  });

  it("denies an allowlisted name that resolves to the metadata IP (DNS rebinding)", async () => {
    const port = await proxy({
      allow: ["registry.npmjs.org"],
      resolve: async () => "169.254.169.254",
    });
    expect(status(await raw(port, connectRequest("registry.npmjs.org:443")))).toBe(403);
  });

  it("forwards plain HTTP to an allowlisted host", async () => {
    const upstreamPort = await listen(createServer((_, res) => res.end("registry says hi")));
    const port = await proxy({
      allow: ["registry.test"],
      resolve: async () => "127.0.0.1",
      allowLoopback: true,
    });
    const reply = await raw(
      port,
      `GET http://registry.test:${upstreamPort}/pkg HTTP/1.1\r\nHost: registry.test\r\nConnection: close\r\n\r\n`,
    );
    expect(status(reply)).toBe(200);
    expect(reply).toContain("registry says hi");
  });
});
