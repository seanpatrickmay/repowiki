import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Screenshot } from "@repowiki/core";
import { type Browser, type BrowserContext, chromium } from "playwright-core";
import { type PageInfo, type ShotPlan, uniqueSlug } from "./match.ts";
import type { ScreenshotSink } from "./sink.ts";

const PLACEHOLDER_IMAGE =
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#9aa7b8"/><stop offset="1" stop-color="#5d6b80"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/></svg>';

export const VIEWPORT = { width: 1280, height: 800 } as const;

/** The headless shell Playwright cached, if any; `REPOWIKI_CHROMIUM` overrides it. */
export function findChromium(): string | null {
  const fromEnv = process.env.REPOWIKI_CHROMIUM;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const cache = join(homedir(), "Library", "Caches", "ms-playwright");
  const linux = join(homedir(), ".cache", "ms-playwright");
  for (const root of [cache, linux]) {
    if (!existsSync(root)) continue;
    const shells = readdirSync(root)
      .filter((name) => name.startsWith("chromium_headless_shell-"))
      .sort()
      .reverse();
    for (const shell of shells) {
      for (const sub of readdirSync(join(root, shell))) {
        const candidate = join(root, shell, sub, "chrome-headless-shell");
        if (existsSync(candidate)) return candidate;
      }
    }
  }
  return null;
}

/** A proxy address nothing answers on: whatever the browser sends through it fails. */
const DEAD_PROXY = "http://127.0.0.1:9";

/**
 * A browser for one sandboxed app at `origin`. The app's JavaScript runs here, on the host, so
 * the route filter in `isolatedContext` is not enough: it does not see WebSockets or WebRTC.
 * Every connection except to the app's own host and port goes to a dead proxy (`<-loopback>`
 * sends other loopback ports through it too; a later bypass rule wins, so the app's comes last),
 * and WebRTC may not use UDP outside a proxy.
 */
export async function openBrowser(origin: string): Promise<Browser> {
  const executablePath = findChromium() ?? undefined;
  return chromium.launch({
    executablePath,
    args: [
      "--no-sandbox",
      "--disable-dev-shm-usage",
      `--proxy-server=${DEAD_PROXY}`,
      `--proxy-bypass-list=<-loopback>;${new URL(origin).host}`,
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
  });
}

/**
 * A browser context that may talk to the app under test and nothing else: every other origin
 * (fonts, analytics, a link an injected page points at) is aborted, so a capture never fetches
 * from the open internet and never reaches a host service.
 */
export async function isolatedContext(
  browser: Browser,
  origin: string,
  onBlocked?: (url: string) => void,
): Promise<BrowserContext> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    serviceWorkers: "block",
    acceptDownloads: false,
  });
  await context.route("**/*", (route) => {
    const request = route.request();
    const url = request.url();
    if (url.startsWith(`${origin}/`) || url === origin || url.startsWith("data:"))
      return route.continue();
    onBlocked?.(url);
    // Nothing leaves the sandbox. A foreign image becomes a neutral placeholder so the layout it
    // belongs to still shows; any other foreign resource (script, font, frame) is dropped.
    if (request.resourceType() === "image") {
      return route.fulfill({ status: 200, contentType: "image/svg+xml", body: PLACEHOLDER_IMAGE });
    }
    return route.abort("blockedbyclient");
  });
  return context;
}

const PAGE_SCRIPT = `(() => {
  const text = (el) => (el.textContent || "").replace(/\\s+/g, " ").trim();
  return {
    title: document.title || "",
    headings: [...document.querySelectorAll("h1,h2,h3")]
      .filter((el) => !el.closest("nav,header,footer,aside"))
      .slice(0, 8)
      .map(text)
      .filter(Boolean),
    signals: [
      ...(document.querySelector("main pre code, main pre, article pre") ? ["code"] : []),
      ...(document.querySelector("pre[class*=language-], pre code[class*=language-]") ? ["syntax highlighting"] : []),
    ],
    links: [...document.querySelectorAll("a[href]")].map((a) => a.getAttribute("href") || ""),
  };
})()`;

const asRoute = (href: string, base: URL): string | null => {
  try {
    const url = new URL(href, base);
    if (url.origin !== base.origin) return null;
    if (
      /\.(?:png|jpe?g|gif|svg|webp|ico|css|js|json|xml|txt|pdf|zip|woff2?|mp4)$/i.test(url.pathname)
    )
      return null;
    return url.pathname;
  } catch {
    return null;
  }
};

/** Breadth-first crawl of same-origin pages: route, title, headings. Bounded in pages and time. */
export async function discoverPages(
  context: BrowserContext,
  baseUrl: string,
  options: { maxPages?: number; depth?: number; timeoutMs?: number } = {},
): Promise<PageInfo[]> {
  const base = new URL(baseUrl);
  const maxPages = options.maxPages ?? 40;
  const maxDepth = options.depth ?? 2;
  const deadline = Date.now() + (options.timeoutMs ?? 90_000);
  const seen = new Set<string>(["/"]);
  const queue: { route: string; depth: number }[] = [{ route: "/", depth: 0 }];
  const pages: PageInfo[] = [];
  const page = await context.newPage();
  try {
    while (queue.length > 0 && pages.length < maxPages && Date.now() < deadline) {
      const next = queue.shift();
      if (!next) break;
      try {
        const response = await page.goto(new URL(next.route, base).href, {
          waitUntil: "domcontentloaded",
          timeout: 12_000,
        });
        if (!response || response.status() >= 400) continue;
        const found = (await page.evaluate(PAGE_SCRIPT)) as {
          title: string;
          headings: string[];
          signals: string[];
          links: string[];
        };
        pages.push({
          route: next.route,
          title: found.title,
          headings: found.headings,
          signals: found.signals,
        });
        if (next.depth >= maxDepth) continue;
        for (const href of found.links) {
          const route = asRoute(href, new URL(next.route, base));
          if (route && !seen.has(route) && seen.size < maxPages * 4) {
            seen.add(route);
            queue.push({ route, depth: next.depth + 1 });
          }
        }
      } catch {
        // an unreachable page is simply not a candidate
      }
    }
  } finally {
    await page.close();
  }
  return pages;
}

/** Capture each planned page, store it through the sink, and describe it for `screenshots.json`. */
export async function captureShots(
  context: BrowserContext,
  baseUrl: string,
  plan: readonly ShotPlan[],
  sink: ScreenshotSink,
  options: { now?: () => Date; log?: (line: string) => void } = {},
): Promise<Record<string, Screenshot[]>> {
  const now = options.now ?? (() => new Date());
  const byFeature: Record<string, Screenshot[]> = {};
  const slugs = new Map<string, Set<string>>();
  const page = await context.newPage();
  try {
    for (const shot of plan) {
      try {
        await page.goto(new URL(shot.route, baseUrl).href, { waitUntil: "load", timeout: 15_000 });
        await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(400);
        const body = await page.screenshot({ type: "png" });
        const taken = byFeature[shot.featureId] ?? [];
        const names = slugs.get(shot.featureId) ?? new Set<string>();
        slugs.set(shot.featureId, names);
        const name = `${uniqueSlug(shot.route, names)}.png`;
        const file = `screenshots/${shot.featureId}/${name}`;
        await sink.put(file, body, "image/png");
        taken.push({
          file,
          caption: shot.caption,
          route: shot.route,
          width: VIEWPORT.width,
          height: VIEWPORT.height,
          sha256: createHash("sha256").update(body).digest("hex"),
          capturedAt: now().toISOString(),
        });
        byFeature[shot.featureId] = taken;
        options.log?.(`captured ${shot.featureId} ${shot.route}`);
      } catch (error) {
        options.log?.(
          `skipped ${shot.featureId} ${shot.route}: ${(error as Error).message.split("\n")[0]}`,
        );
      }
    }
  } finally {
    await page.close();
  }
  return byFeature;
}
