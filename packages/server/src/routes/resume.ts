import {
  authorize,
  dayOf,
  PLANS,
  ProposedLink,
  REFUSALS,
  RESUME_LIMITS,
  ResumeFormat,
  ResumeLinkStyle,
  sanitizeLinkPlan,
  validateResumeUpload,
} from "@repowiki/hosted";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { HttpError, readJson } from "../http/body.ts";
import type { Route } from "../http/router.ts";
import { html, json, redirect } from "../http/server.ts";
import { checkMutation, currentSession } from "../http/session.ts";
import { pageSession } from "../pages/refusal.ts";
import { type ResumeInitialState, resumePage } from "../pages/resume.ts";
import {
  RESUME_SCRIPT,
  RESUME_SCRIPT_PATH,
  RESUME_STYLE,
  RESUME_STYLE_PATH,
} from "../pages/resume-assets.ts";
import { buildUserCatalog, matchResumeSpans, resumeProviderFor } from "../resume/match.ts";
import { applyPdfLinks, parsePdfSpans } from "../resume/pdf.ts";
import { JORDAN_SAMPLE_TEX, jordanSampleCatalog, jordanSamplePdf } from "../resume/sample.ts";
import { applyTexLinks, parseTexSpans } from "../resume/tex.ts";
import { activeHandle } from "../store/accounts.ts";

/** Base64 overhead for a 2 MB PDF (~2.73 MB) + JSON envelope margin. */
const RESUME_JSON_LIMIT = 3_200_000;

const MatchRequestBody = z.strictObject({
  format: ResumeFormat,
  filename: z.string().min(1).max(200),
  contentBase64: z.string().optional(),
  csrf: z.string().optional(),
  sample: z.boolean().optional(),
});

const ExportRequestBody = z.strictObject({
  format: ResumeFormat,
  filename: z.string().min(1).max(200),
  contentBase64: z.string().min(1),
  links: z.array(ProposedLink).max(RESUME_LIMITS.maxLinks),
  addHyperref: z.boolean().optional(),
  linkStyle: ResumeLinkStyle.optional(),
  csrf: z.string().min(1),
});

function safeDownloadName(filename: string, ext: "pdf" | "tex"): string {
  const base = filename
    .replace(/\.(pdf|tex)$/i, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${base || "resume"}-linked.${ext}`;
}

function decodeBase64(value: string): Buffer {
  const clean = value.replace(/\s+/g, "");
  if (clean.length === 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) {
    throw new HttpError(400, "Invalid base64 file content.");
  }
  return Buffer.from(clean, "base64");
}

function isPdfBytes(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

/**
 * Resume Auto-Linker routes on `appOrigin` (US-1..US-4):
 * - `GET /resume` — interactive upload + live sample sandbox
 * - `POST /resume/match` — in-memory extract & AI/deterministic match (Free: 3/day, Pro: unlimited)
 * - `POST /resume/export` — zero-reflow PDF / `\href` LaTeX download (Pro only; 402/billing on Free)
 */
export function resumeRoutes(deps: Deps): Route[] {
  // Zero-PII in-memory UTC daily counter for Free's 3-preview/day quota (AC-4.1, AC-4.3).
  const dailyUsage = new Map<string, { day: string; count: number }>();

  function matchesToday(accountId: string, now: string): number {
    const today = dayOf(now);
    const rec = dailyUsage.get(accountId);
    if (rec === undefined || rec.day !== today) return 0;
    return rec.count;
  }

  function recordMatch(accountId: string, now: string): number {
    const today = dayOf(now);
    for (const [k, v] of dailyUsage) {
      if (v.day !== today) dailyUsage.delete(k);
    }
    const next = matchesToday(accountId, now) + 1;
    dailyUsage.set(accountId, { day: today, count: next });
    return next;
  }

  async function buildSampleInitial(
    format: "pdf" | "tex",
    canExport: boolean,
    remainingFreeToday: number | null,
  ): Promise<ResumeInitialState> {
    const catalog = jordanSampleCatalog(deps.config.publicOrigin);
    if (format === "pdf") {
      const pdfBytes = await jordanSamplePdf();
      const parsed = await parsePdfSpans(pdfBytes);
      const plan = await matchResumeSpans({
        format: "pdf",
        spans: parsed.spans,
        catalog,
        provider: null,
      });
      return {
        ok: true,
        format: "pdf",
        filename: "jordan-avery-resume.pdf",
        plan,
        spans: parsed.spans,
        catalog,
        isSample: true,
        canExport,
        remainingFreeToday,
      };
    }
    const parsed = parseTexSpans(JORDAN_SAMPLE_TEX);
    const plan = await matchResumeSpans({
      format: "tex",
      spans: parsed.spans,
      catalog,
      needsHyperref: !parsed.hasHyperref,
      provider: null,
    });
    const patched = applyTexLinks(JORDAN_SAMPLE_TEX, parsed.spans, plan.links, {
      addHyperref: !parsed.hasHyperref,
      filename: "jordan-avery-resume.tex",
    });
    return {
      ok: true,
      format: "tex",
      filename: "jordan-avery-resume.tex",
      plan,
      spans: parsed.spans,
      catalog,
      diff: patched.diff,
      rawTex: JORDAN_SAMPLE_TEX,
      isSample: true,
      canExport,
      remainingFreeToday,
    };
  }

  return [
    {
      method: "GET",
      pattern: RESUME_STYLE_PATH,
      handler: async () => ({
        status: 200,
        headers: {
          "content-type": "text/css; charset=utf-8",
          "cache-control": "public, max-age=300",
        },
        body: RESUME_STYLE,
      }),
    },
    {
      method: "GET",
      pattern: RESUME_SCRIPT_PATH,
      handler: async () => ({
        status: 200,
        headers: {
          "content-type": "text/javascript; charset=utf-8",
          "cache-control": "public, max-age=300",
        },
        body: RESUME_SCRIPT,
      }),
    },
    {
      method: "GET",
      pattern: "/resume",
      handler: async (request) => {
        const now = deps.now();
        const session = await currentSession(deps.db, deps.config, request, now);
        const wantSample = request.query.get("sample") === "1" || session === null;
        const sampleFormat = request.query.get("format") === "pdf" ? "pdf" : "tex";

        if (session === null) {
          const initial = await buildSampleInitial(sampleFormat, false, null);
          return html(
            200,
            resumePage({
              session: null,
              plan: null,
              remainingFreeToday: null,
              publishedProjectsCount: 0,
              initial,
            }),
            { "cache-control": "private, no-store" },
          );
        }

        const handle = await activeHandle(deps.db, session.account.id);
        const catalog =
          handle === null ? null : await buildUserCatalog(deps, session.account, handle);
        const publishedProjectsCount = catalog?.projects.length ?? 0;
        const freeLimit = PLANS[session.account.plan].resumeMatchesPerDay;
        const remainingFreeToday =
          freeLimit === null
            ? null
            : Math.max(0, freeLimit - matchesToday(session.account.id, now));
        const showInitialSample = wantSample || publishedProjectsCount === 0;
        const initial = showInitialSample
          ? await buildSampleInitial(
              sampleFormat,
              session.account.plan === "pro",
              remainingFreeToday,
            )
          : null;

        return html(
          200,
          resumePage({
            session: pageSession(session),
            plan: session.account.plan,
            remainingFreeToday,
            publishedProjectsCount,
            initial,
          }),
          { "cache-control": "private, no-store" },
        );
      },
    },
    {
      method: "POST",
      pattern: "/resume/match",
      handler: async (request) => {
        const now = deps.now();
        const session = await currentSession(deps.db, deps.config, request, now);
        const body = await readJson(request.raw, MatchRequestBody, RESUME_JSON_LIMIT);

        // Interactive sample sandbox (works even signed out; deterministic, zero LLM spend).
        const isSample = body.sample === true || session === null;
        if (isSample) {
          const origin = request.headers.origin;
          if (typeof origin !== "string" || origin !== deps.config.appOrigin) {
            throw new HttpError(403, "This request did not come from RepoWiki.");
          }
          const canExport = session?.account.plan === "pro";
          const freeLimit = session ? PLANS[session.account.plan].resumeMatchesPerDay : null;
          const remaining =
            session && freeLimit !== null
              ? Math.max(0, freeLimit - matchesToday(session.account.id, now))
              : null;

          if (!body.contentBase64) {
            const sample = await buildSampleInitial(body.format, canExport, remaining);
            return json(200, sample, { "cache-control": "private, no-store" });
          }

          const rawBytes = decodeBase64(body.contentBase64);
          const valid = validateResumeUpload({
            format: body.format,
            filename: body.filename,
            byteLength: rawBytes.byteLength,
          });
          if (!valid.ok) {
            return json(
              400,
              {
                ok: false,
                code: valid.code,
                message: valid.detail ?? REFUSALS[valid.code].message,
              },
              { "cache-control": "private, no-store" },
            );
          }

          const catalog = jordanSampleCatalog(deps.config.publicOrigin);
          if (body.format === "pdf") {
            if (!isPdfBytes(rawBytes)) {
              return json(400, {
                ok: false,
                code: "invalid-input",
                message: "Not a valid PDF file.",
              });
            }
            const parsed = await parsePdfSpans(rawBytes);
            const plan = await matchResumeSpans({
              format: "pdf",
              spans: parsed.spans,
              catalog,
              provider: null,
            });
            return json(
              200,
              {
                ok: true,
                format: "pdf",
                filename: body.filename,
                plan,
                spans: parsed.spans,
                pages: parsed.pages,
                catalog,
                isSample: true,
                canExport,
                remainingFreeToday: remaining,
              },
              { "cache-control": "private, no-store" },
            );
          }

          const texText = rawBytes.toString("utf8");
          const parsed = parseTexSpans(texText);
          const plan = await matchResumeSpans({
            format: "tex",
            spans: parsed.spans,
            catalog,
            needsHyperref: !parsed.hasHyperref,
            provider: null,
          });
          const patched = applyTexLinks(texText, parsed.spans, plan.links, {
            addHyperref: !parsed.hasHyperref,
            filename: body.filename,
          });
          return json(
            200,
            {
              ok: true,
              format: "tex",
              filename: body.filename,
              plan,
              spans: parsed.spans,
              catalog,
              diff: patched.diff,
              rawTex: texText,
              isSample: true,
              canExport,
              remainingFreeToday: remaining,
            },
            { "cache-control": "private, no-store" },
          );
        }

        // Signed-in user matching against their real published RepoWiki catalog.
        checkMutation(deps.config, request.headers, session, body.csrf ?? null);
        const usedToday = matchesToday(session.account.id, now);
        const verdict = authorize("resume.match", {
          now,
          caller: { kind: "account", account: session.account },
          resumeMatchesToday: usedToday,
        });
        if (!verdict.ok) {
          return json(
            REFUSALS[verdict.code].status,
            {
              ok: false,
              code: verdict.code,
              message: REFUSALS[verdict.code].message,
              billingUrl: "/billing",
            },
            { "cache-control": "private, no-store" },
          );
        }

        if (!body.contentBase64) {
          throw new HttpError(400, "Upload a PDF or LaTeX resume file.");
        }
        const rawBytes = decodeBase64(body.contentBase64);
        const valid = validateResumeUpload({
          format: body.format,
          filename: body.filename,
          byteLength: rawBytes.byteLength,
        });
        if (!valid.ok) {
          return json(
            400,
            { ok: false, code: valid.code, message: valid.detail ?? REFUSALS[valid.code].message },
            { "cache-control": "private, no-store" },
          );
        }

        const handle = await activeHandle(deps.db, session.account.id);
        if (handle === null) {
          return json(
            400,
            { ok: false, code: "invalid-input", message: "Publish at least one project first." },
            { "cache-control": "private, no-store" },
          );
        }
        const catalog = await buildUserCatalog(deps, session.account, handle);
        const provider = resumeProviderFor(deps);

        const nextUsed = recordMatch(session.account.id, now);
        const freeLimit = PLANS[session.account.plan].resumeMatchesPerDay;
        const remainingFreeToday = freeLimit === null ? null : Math.max(0, freeLimit - nextUsed);
        const canExport = session.account.plan === "pro";

        if (body.format === "pdf") {
          if (!isPdfBytes(rawBytes)) {
            return json(400, {
              ok: false,
              code: "invalid-input",
              message: "Not a valid PDF file.",
            });
          }
          const parsed = await parsePdfSpans(rawBytes);
          const plan = await matchResumeSpans({
            format: "pdf",
            spans: parsed.spans,
            catalog,
            provider,
          });
          return json(
            200,
            {
              ok: true,
              format: "pdf",
              filename: body.filename,
              plan,
              spans: parsed.spans,
              pages: parsed.pages,
              catalog,
              isSample: false,
              canExport,
              remainingFreeToday,
            },
            { "cache-control": "private, no-store" },
          );
        }

        const texText = rawBytes.toString("utf8");
        const parsed = parseTexSpans(texText);
        const plan = await matchResumeSpans({
          format: "tex",
          spans: parsed.spans,
          catalog,
          needsHyperref: !parsed.hasHyperref,
          provider,
        });
        const patched = applyTexLinks(texText, parsed.spans, plan.links, {
          addHyperref: !parsed.hasHyperref,
          filename: body.filename,
        });
        return json(
          200,
          {
            ok: true,
            format: "tex",
            filename: body.filename,
            plan,
            spans: parsed.spans,
            catalog,
            diff: patched.diff,
            rawTex: texText,
            isSample: false,
            canExport,
            remainingFreeToday,
          },
          { "cache-control": "private, no-store" },
        );
      },
    },
    {
      method: "POST",
      pattern: "/resume/export",
      handler: async (request) => {
        const now = deps.now();
        const session = await currentSession(deps.db, deps.config, request, now);
        const body = await readJson(request.raw, ExportRequestBody, RESUME_JSON_LIMIT);
        checkMutation(deps.config, request.headers, session, body.csrf);

        const verdict = authorize("resume.export", {
          now,
          caller: { kind: "account", account: session.account },
        });
        if (!verdict.ok) {
          const acceptsJson = String(request.headers.accept ?? "").includes("application/json");
          if (!acceptsJson) return redirect("/billing", 303);
          return json(
            REFUSALS[verdict.code].status,
            {
              ok: false,
              code: verdict.code,
              message: REFUSALS[verdict.code].message,
              billingUrl: "/billing",
            },
            { "cache-control": "private, no-store" },
          );
        }

        const rawBytes = decodeBase64(body.contentBase64);
        const valid = validateResumeUpload({
          format: body.format,
          filename: body.filename,
          byteLength: rawBytes.byteLength,
        });
        if (!valid.ok) {
          return json(
            400,
            { ok: false, code: valid.code, message: valid.detail ?? REFUSALS[valid.code].message },
            { "cache-control": "private, no-store" },
          );
        }

        const handle = await activeHandle(deps.db, session.account.id);
        if (handle === null) {
          throw new HttpError(400, "No active RepoWiki handle found.");
        }
        const catalog = await buildUserCatalog(deps, session.account, handle);
        const downloadName = safeDownloadName(body.filename, body.format);

        if (body.format === "pdf") {
          if (!isPdfBytes(rawBytes)) {
            throw new HttpError(400, "Not a valid PDF file.");
          }
          const parsed = await parsePdfSpans(rawBytes);
          const sanitized = sanitizeLinkPlan({
            format: "pdf",
            links: body.links,
            spans: parsed.spans,
            catalog,
          });
          const patched = await applyPdfLinks(rawBytes, parsed.spans, sanitized.links, {
            linkStyle: body.linkStyle ?? "none",
          });
          return {
            status: 200,
            headers: {
              "content-type": "application/pdf",
              "content-disposition": `attachment; filename="${downloadName}"`,
              "cache-control": "private, no-store",
              "x-applied-links": String(patched.appliedCount),
            },
            body: patched.bytes,
          };
        }

        const texText = rawBytes.toString("utf8");
        const parsed = parseTexSpans(texText);
        const sanitized = sanitizeLinkPlan({
          format: "tex",
          links: body.links,
          spans: parsed.spans,
          catalog,
          needsHyperref: !parsed.hasHyperref,
        });
        const patched = applyTexLinks(texText, parsed.spans, sanitized.links, {
          addHyperref: body.addHyperref ?? true,
          filename: body.filename,
        });
        return {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "content-disposition": `attachment; filename="${downloadName}"`,
            "cache-control": "private, no-store",
            "x-applied-links": String(patched.appliedCount),
          },
          body: patched.patched,
        };
      },
    },
  ];
}
