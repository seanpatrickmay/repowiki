import { z } from "zod";
import { ok, type Result, refused } from "./result.ts";
import { Slug } from "./urls.ts";

/** Hard boundaries for the Resume Auto-Linker (US-1..US-4). */
export const RESUME_LIMITS = {
  pdfMaxBytes: 2 * 1024 * 1024,
  texMaxBytes: 200 * 1024,
  maxPages: 10,
  maxLinks: 50,
  freeMatchesPerDay: 3,
} as const;

export const ResumeFormat = z.enum(["pdf", "tex"]);
export type ResumeFormat = z.infer<typeof ResumeFormat>;

export const ResumeLinkStyle = z.enum(["none", "underline"]);
export type ResumeLinkStyle = z.infer<typeof ResumeLinkStyle>;

export const LinkConfidence = z.enum(["high", "medium"]);
export type LinkConfidence = z.infer<typeof LinkConfidence>;

export const TargetKind = z.enum(["profile", "project", "feature"]);
export type TargetKind = z.infer<typeof TargetKind>;

export const ResumeUpload = z.strictObject({
  format: ResumeFormat,
  filename: z.string().min(1).max(200),
  byteLength: z.int().positive(),
});
export type ResumeUpload = z.infer<typeof ResumeUpload>;

export const CatalogFeature = z.strictObject({
  id: z.string().min(1).max(120),
  title: z.string().min(1).max(200),
  summary: z.string().max(600),
  url: z.url(),
});
export type CatalogFeature = z.infer<typeof CatalogFeature>;

export const CatalogProject = z.strictObject({
  slug: Slug,
  title: z.string().min(1).max(200),
  summary: z.string().max(800),
  url: z.url(),
  technologies: z.array(z.string().min(1).max(60)).max(30),
  features: z.array(CatalogFeature).max(100),
});
export type CatalogProject = z.infer<typeof CatalogProject>;

export const ResumeCatalog = z.strictObject({
  handle: z.string().min(1).max(64),
  displayName: z.string().min(1).max(120),
  profileUrl: z.url(),
  projects: z.array(CatalogProject).max(20),
});
export type ResumeCatalog = z.infer<typeof ResumeCatalog>;

export const TexSpan = z.strictObject({
  id: z.string().min(1).max(80),
  kind: z.literal("tex"),
  line: z.int().positive(),
  startOffset: z.int().nonnegative(),
  endOffset: z.int().positive(),
  text: z.string().min(1),
});
export type TexSpan = z.infer<typeof TexSpan>;

export const PdfSpan = z.strictObject({
  id: z.string().min(1).max(80),
  kind: z.literal("pdf"),
  page: z.int().positive(),
  x: z.number(),
  y: z.number(),
  width: z.number().nonnegative(),
  height: z.number().nonnegative(),
  text: z.string().min(1),
});
export type PdfSpan = z.infer<typeof PdfSpan>;

export const ResumeSpan = z.discriminatedUnion("kind", [TexSpan, PdfSpan]);
export type ResumeSpan = z.infer<typeof ResumeSpan>;

export const ProposedLink = z.strictObject({
  id: z.string().min(1).max(80),
  spanId: z.string().min(1).max(80),
  matchedText: z.string().min(1).max(200),
  targetUrl: z.url(),
  targetKind: TargetKind,
  targetTitle: z.string().min(1).max(200),
  targetSummary: z.string().max(600),
  confidence: LinkConfidence,
  reason: z.string().min(1).max(300),
  enabled: z.boolean().default(true),
});
export type ProposedLink = z.infer<typeof ProposedLink>;

export const ResumeLinkPlan = z.strictObject({
  format: ResumeFormat,
  links: z.array(ProposedLink).max(RESUME_LIMITS.maxLinks),
  needsHyperref: z.boolean().default(false),
});
export type ResumeLinkPlan = z.infer<typeof ResumeLinkPlan>;

export interface CatalogTarget {
  kind: TargetKind;
  title: string;
  summary: string;
  url: string;
}

/** Validate uploaded resume format and byte size against the pure contract limits (AC-4.1). */
export function validateResumeUpload(input: unknown): Result<ResumeUpload> {
  const parsed = ResumeUpload.safeParse(input);
  if (!parsed.success) {
    return refused("invalid-input", parsed.error.issues[0]?.message ?? "invalid resume upload");
  }
  const { format, byteLength } = parsed.data;
  const max = format === "pdf" ? RESUME_LIMITS.pdfMaxBytes : RESUME_LIMITS.texMaxBytes;
  if (byteLength > max) {
    const label = format === "pdf" ? "2 MB" : "200 KB";
    return refused("invalid-input", `Resume file exceeds the ${label} limit for ${format}.`);
  }
  return ok(parsed.data);
}

/** Every valid RepoWiki destination URL in the user's published catalog (profile, project, feature). */
export function catalogTargets(catalog: ResumeCatalog): ReadonlyMap<string, CatalogTarget> {
  const map = new Map<string, CatalogTarget>();
  map.set(catalog.profileUrl, {
    kind: "profile",
    title: `${catalog.displayName} · RepoWiki`,
    summary: `Published RepoWiki profile for ${catalog.displayName} (@${catalog.handle}).`,
    url: catalog.profileUrl,
  });
  for (const project of catalog.projects) {
    map.set(project.url, {
      kind: "project",
      title: project.title,
      summary: project.summary,
      url: project.url,
    });
    for (const feature of project.features) {
      map.set(feature.url, {
        kind: "feature",
        title: `${project.title} · ${feature.title}`,
        summary: feature.summary,
        url: feature.url,
      });
    }
  }
  return map;
}

/**
 * Enforce strict Auto-Linker guardrails (AC-3.1..AC-3.3):
 * - Every target URL must exist in the user's catalog.
 * - Every matchedText must be a verbatim substring of its span's text (zero rewriting).
 * - Non-overlapping matches per span (high-confidence and earlier matches win).
 */
export function sanitizeLinkPlan(input: {
  format: ResumeFormat;
  links: readonly ProposedLink[];
  spans: readonly ResumeSpan[];
  catalog: ResumeCatalog;
  needsHyperref?: boolean;
}): ResumeLinkPlan {
  const targets = catalogTargets(input.catalog);
  const bySpan = new Map(input.spans.map((span) => [span.id, span]));
  const occupied = new Map<string, [number, number][]>();

  const ordered = [...input.links].sort((a, b) => {
    if (a.confidence === b.confidence) return 0;
    return a.confidence === "high" ? -1 : 1;
  });

  const accepted: ProposedLink[] = [];
  for (const candidate of ordered) {
    if (accepted.length >= RESUME_LIMITS.maxLinks) break;
    const target = targets.get(candidate.targetUrl);
    if (target === undefined) continue;
    const span = bySpan.get(candidate.spanId);
    if (span === undefined) continue;
    const matched = candidate.matchedText;
    if (matched.trim().length === 0) continue;
    const start = span.text.indexOf(matched);
    if (start === -1) continue;
    const end = start + matched.length;
    const ranges = occupied.get(span.id) ?? [];
    if (ranges.some(([s, e]) => start < e && end > s)) continue;
    ranges.push([start, end]);
    occupied.set(span.id, ranges);
    accepted.push({
      ...candidate,
      targetKind: target.kind,
      targetTitle: target.title,
      targetSummary: target.summary,
    });
  }

  return ResumeLinkPlan.parse({
    format: input.format,
    links: accepted,
    needsHyperref: input.needsHyperref ?? false,
  });
}

/** UTC calendar date key ("YYYY-MM-DD") for Free's daily resume preview quota. */
export function dayOf(at: string): string {
  return new Date(at).toISOString().slice(0, 10);
}
