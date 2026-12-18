// The browser runs on the host and executes the sandboxed app's JavaScript, so the capture
// context is a trust boundary too: a page may reach its own origin and nothing else, by any
// transport. Skipped when no Chromium is cached.
import { createServer, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findChromium, isolatedContext, openBrowser } from "./capture.ts";

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve((server.address() as AddressInfo).port)),
  );

describe.skipIf(findChromium() === null)("isolatedContext (host browser)", () => {
  // A host service the app must not reach: it records every connection, HTTP or WebSocket.
  const hits: string[] = [];
  const host = createServer((req, res) => {
    hits.push(`http ${req.url}`);
    res.end("secret");
  });
  host.on("upgrade", (req, socket: Socket) => {
    hits.push(`ws ${req.url}`);
    socket.destroy();
  });
  host.on("connection", () => hits.push("tcp"));
  let hostPort = 0;
  const app = createServer((req, res) => {
    if (req.url === "/ws-own") return void res.writeHead(400).end();
    res.setHeader("content-type", "text/html");
    res.end(`<title>App</title><h1>App</h1><script>
      window.result = new Promise((done) => {
        const out = [];
        fetch("http://127.0.0.1:${hostPort}/fetch").then(() => out.push("fetch-ok"), () => out.push("fetch-blocked"));
        const ws = new WebSocket("ws://127.0.0.1:${hostPort}/ws");
        ws.onopen = () => out.push("ws-open");
        ws.onerror = () => out.push("ws-error");
        setTimeout(() => done(out), 2500);
      });
    </script>`);
  });
  let appPort = 0;
  beforeAll(async () => {
    hostPort = await listen(host);
    appPort = await listen(app);
  });
  afterAll(() => {
    host.close();
    app.close();
  });

  it("serves the app's own origin but lets no request or WebSocket reach another host port", async () => {
    const origin = `http://127.0.0.1:${appPort}`;
    const browser = await openBrowser(origin);
    try {
      const context = await isolatedContext(browser, origin);
      const page = await context.newPage();
      const response = await page.goto(`${origin}/`);
      expect(response?.status()).toBe(200);
      expect(await page.textContent("h1")).toBe("App");
      const out = (await page.evaluate("window.result")) as string[];
      expect(out).toContain("fetch-blocked");
      expect(out).not.toContain("ws-open");
      expect(hits).toEqual([]);
    } finally {
      await browser.close();
    }
  }, 60_000);
});
