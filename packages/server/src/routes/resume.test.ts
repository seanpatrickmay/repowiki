import { PDFDocument, StandardFonts } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp, type Deps } from "../app.ts";
import type { App } from "../http/server.ts";
import { RESUME_SCRIPT_PATH, RESUME_STYLE_PATH } from "../pages/resume-assets.ts";
import { resumeRoutes } from "./resume.ts";
import { call, generatedProject, testDeps } from "./test-app.ts";

let deps: Deps;
let app: App;

beforeEach(async () => {
  deps = await testDeps();
  app = createApp(deps, resumeRoutes(deps));
});

afterEach(async () => deps.db.close());

async function publishDemoProject(plan: "free" | "pro" = "free") {
  const gen = await generatedProject(deps);
  await deps.db.query(
    `UPDATE projects SET body = body || '{"state":"published","currentVersion":1}'::jsonb WHERE id = $1`,
    [gen.projectId],
  );
  if (plan === "pro") {
    await deps.db.query(
      `UPDATE accounts SET body = body || '{"plan":"pro"}'::jsonb WHERE id = $1`,
      [gen.accountId],
    );
  }
  return gen;
}

async function makeUserPdf(textLines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 720;
  for (const line of textLines) {
    page.drawText(line, { x: 72, y, size: 11, font });
    y -= 20;
  }
  return doc.save();
}

describe("Resume Auto-Linker routes (US-1..US-4)", () => {
  it("renders the interactive sample sandbox on GET /resume when signed out, with strict CSP (zero inline JS/CSS)", async () => {
    const reply = await call(app, { path: "/resume" });
    expect(reply.status).toBe(200);
    const html = String(reply.body);
    expect(html).toContain("Auto-link your PDF or LaTeX resume");
    expect(html).toContain("Interactive Sample Sandbox");
    expect(html).toContain("AlphaSettler");
    expect(html).toContain("parallel MCTS search");
    expect(html).toContain(`<link rel="stylesheet" href="${RESUME_STYLE_PATH}">`);
    expect(html).toContain(`<script src="${RESUME_SCRIPT_PATH}" defer></script>`);
    // Strict CSP: zero inline styles or inline scripts
    expect(html).not.toMatch(/style=|<style/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);

    const css = await call(app, { path: RESUME_STYLE_PATH });
    expect(css.status).toBe(200);
    expect(css.headers?.["content-type"]).toContain("text/css");
    const js = await call(app, { path: RESUME_SCRIPT_PATH });
    expect(js.status).toBe(200);
    expect(js.headers?.["content-type"]).toContain("text/javascript");
  });

  it("matches Jordan Avery's sample .tex and .pdf via POST /resume/match without signing in", async () => {
    const headers = {
      origin: deps.config.appOrigin,
      "content-type": "application/json",
    };
    const texReply = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({ format: "tex", filename: "jordan.tex", sample: true }),
    });
    expect(texReply.status).toBe(200);
    const texData = JSON.parse(String(texReply.body));
    expect(texData.ok).toBe(true);
    expect(texData.isSample).toBe(true);
    expect(texData.plan.links.length).toBeGreaterThanOrEqual(6);
    expect(texData.diff).toContain("\\href{");

    const pdfReply = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({ format: "pdf", filename: "jordan.pdf", sample: true }),
    });
    expect(pdfReply.status).toBe(200);
    const pdfData = JSON.parse(String(pdfReply.body));
    expect(pdfData.ok).toBe(true);
    expect(pdfData.format).toBe("pdf");
    expect(pdfData.plan.links.length).toBeGreaterThanOrEqual(6);
  });

  it("enforces Free's 3-preview/day quota, zero retention, and Pro gate on export (AC-4.1..AC-4.3)", async () => {
    const { cookie, csrf } = await publishDemoProject("free");
    const userTex = `\\documentclass{article}
\\begin{document}
\\textbf{Demo Developer}
\\section{Projects}
\\textbf{demo-repo}
\\item Built Ingest pipeline for fixtures.
\\end{document}
`;
    const contentBase64 = Buffer.from(userTex, "utf8").toString("base64");
    const headers = {
      cookie,
      origin: deps.config.appOrigin,
      "content-type": "application/json",
      accept: "application/json",
    };

    const objectsBefore = await deps.objects.list("");

    // Previews 1, 2, 3 succeed on Free
    let lastPlan: { links: unknown[] } = { links: [] };
    for (let i = 1; i <= 3; i++) {
      const reply = await call(app, {
        method: "POST",
        path: "/resume/match",
        headers,
        body: JSON.stringify({
          format: "tex",
          filename: "my-resume.tex",
          contentBase64,
          csrf,
        }),
      });
      expect(reply.status, `preview ${i}`).toBe(200);
      const body = JSON.parse(String(reply.body));
      expect(body.ok).toBe(true);
      expect(body.canExport).toBe(false);
      expect(body.remainingFreeToday).toBe(3 - i);
      lastPlan = body.plan;
    }

    // 4th preview on Free is refused with 402 plan-resume-limit
    const fourth = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({
        format: "tex",
        filename: "my-resume.tex",
        contentBase64,
        csrf,
      }),
    });
    expect(fourth.status).toBe(402);
    expect(JSON.parse(String(fourth.body))).toMatchObject({
      ok: false,
      code: "plan-resume-limit",
      billingUrl: "/billing",
    });

    // Zero retention: object store has no resume files added
    const objectsAfter = await deps.objects.list("");
    expect(objectsAfter).toEqual(objectsBefore);

    // Export on Free is gated behind Pro (402 JSON or 303 redirect to /billing)
    const freeExportJson = await call(app, {
      method: "POST",
      path: "/resume/export",
      headers,
      body: JSON.stringify({
        format: "tex",
        filename: "my-resume.tex",
        contentBase64,
        links: lastPlan.links,
        csrf,
      }),
    });
    expect(freeExportJson.status).toBe(402);
    expect(JSON.parse(String(freeExportJson.body))).toMatchObject({
      ok: false,
      code: "pro-required",
      billingUrl: "/billing",
    });

    const freeExportHtml = await call(app, {
      method: "POST",
      path: "/resume/export",
      headers: {
        cookie,
        origin: deps.config.appOrigin,
        "content-type": "application/json",
        accept: "text/html",
      },
      body: JSON.stringify({
        format: "tex",
        filename: "my-resume.tex",
        contentBase64,
        links: lastPlan.links,
        csrf,
      }),
    });
    expect(freeExportHtml.status).toBe(303);
    expect(freeExportHtml.headers?.location).toBe("/billing");
  });

  it("exports patched LaTeX and zero-reflow hyperlinked PDF for Pro users (US-1, US-2)", async () => {
    const { cookie, csrf } = await publishDemoProject("pro");
    const headers = {
      cookie,
      origin: deps.config.appOrigin,
      "content-type": "application/json",
      accept: "application/json",
    };

    // 1. LaTeX match + export
    const userTex = `\\documentclass{article}
\\begin{document}
\\textbf{Demo Developer}
\\section{Projects}
\\textbf{demo-repo}
\\end{document}
`;
    const texB64 = Buffer.from(userTex, "utf8").toString("base64");
    const texMatch = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({
        format: "tex",
        filename: "pro-resume.tex",
        contentBase64: texB64,
        csrf,
      }),
    });
    expect(texMatch.status).toBe(200);
    const texMatched = JSON.parse(String(texMatch.body));
    expect(texMatched.canExport).toBe(true);
    expect(texMatched.plan.links.length).toBeGreaterThanOrEqual(1);

    const texExport = await call(app, {
      method: "POST",
      path: "/resume/export",
      headers,
      body: JSON.stringify({
        format: "tex",
        filename: "pro-resume.tex",
        contentBase64: texB64,
        links: texMatched.plan.links,
        addHyperref: true,
        csrf,
      }),
    });
    expect(texExport.status).toBe(200);
    expect(texExport.headers?.["content-disposition"]).toContain("pro-resume-linked.tex");
    const patchedTex = String(texExport.body);
    expect(patchedTex).toContain("\\usepackage{hyperref}");
    expect(patchedTex).toContain(
      `\\href{${deps.config.publicOrigin}/demo-dev/demo-repo/}{demo-repo}`,
    );

    // 2. PDF match + zero-reflow export with native /Subtype /Link annotations
    const pdfBytes = await makeUserPdf(["Demo Developer", "demo-repo — Software project"]);
    const pdfB64 = Buffer.from(pdfBytes).toString("base64");
    const pdfMatch = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({
        format: "pdf",
        filename: "pro-resume.pdf",
        contentBase64: pdfB64,
        csrf,
      }),
    });
    expect(pdfMatch.status).toBe(200);
    const pdfMatched = JSON.parse(String(pdfMatch.body));
    expect(pdfMatched.plan.links.length).toBeGreaterThanOrEqual(1);

    const pdfExport = await call(app, {
      method: "POST",
      path: "/resume/export",
      headers,
      body: JSON.stringify({
        format: "pdf",
        filename: "pro-resume.pdf",
        contentBase64: pdfB64,
        links: pdfMatched.plan.links,
        linkStyle: "underline",
        csrf,
      }),
    });
    expect(pdfExport.status).toBe(200);
    expect(pdfExport.headers?.["content-type"]).toBe("application/pdf");
    expect(pdfExport.headers?.["content-disposition"]).toContain("pro-resume-linked.pdf");
    expect(pdfExport.body).toBeInstanceOf(Uint8Array);

    const exportedPdf = pdfExport.body as Uint8Array;
    const task = getDocument({ data: new Uint8Array(exportedPdf), verbosity: 0 });
    try {
      const doc = await task.promise;
      const p1 = await doc.getPage(1);
      const annots = await p1.getAnnotations();
      const urls = annots.filter((a) => a.subtype === "Link").map((a) => String(a.url));
      expect(urls).toContain(`${deps.config.publicOrigin}/demo-dev/demo-repo/`);
      const text = (await p1.getTextContent()).items
        .map((it) => ("str" in it ? it.str : ""))
        .join(" ");
      expect(text).toContain("demo-repo");
    } finally {
      await task.destroy();
    }
  });

  it("rejects oversized .tex files, invalid PDF magic bytes, and bad CSRF/Origin", async () => {
    const { cookie, csrf } = await publishDemoProject("pro");
    const headers = {
      cookie,
      origin: deps.config.appOrigin,
      "content-type": "application/json",
    };

    const bigTex = Buffer.from("a".repeat(205 * 1024), "utf8").toString("base64");
    const bigReply = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({ format: "tex", filename: "big.tex", contentBase64: bigTex, csrf }),
    });
    expect(bigReply.status).toBe(400);

    const badPdf = Buffer.from("not-a-pdf", "utf8").toString("base64");
    const badPdfReply = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({ format: "pdf", filename: "fake.pdf", contentBase64: badPdf, csrf }),
    });
    expect(badPdfReply.status).toBe(400);

    const badCsrf = await call(app, {
      method: "POST",
      path: "/resume/match",
      headers,
      body: JSON.stringify({
        format: "tex",
        filename: "ok.tex",
        contentBase64: Buffer.from("\\begin{document}Hi\\end{document}").toString("base64"),
        csrf: "wrong",
      }),
    });
    expect(badCsrf.status).toBe(403);
  });
});
