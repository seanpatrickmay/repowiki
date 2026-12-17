import { WikiExport } from "@repowiki/core";
import {
  type Account,
  type CatalogProject,
  LinkConfidence,
  type ProposedLink,
  profileUrl,
  projectUrl,
  type ResumeCatalog,
  type ResumeFormat,
  type ResumeLinkPlan,
  type ResumeSpan,
  sanitizeLinkPlan,
} from "@repowiki/hosted";
import { createClaudeProvider, createLedger, DEFAULT_MODELS, type Provider } from "@repowiki/llm";
import { z } from "zod";
import type { Deps } from "../app.ts";
import { storedEntry } from "../routes/biography-page.ts";
import { generationById, latestRevision, versionOf } from "../store/drafts.ts";
import { projectsOf } from "../store/projects.ts";

const AiProposal = z.object({
  spanId: z.string().min(1),
  matchedText: z.string().min(1),
  targetUrl: z.string().min(1),
  confidence: LinkConfidence,
  reason: z.string().min(1).max(300),
});

const AiMatchResponse = z.object({
  matches: z.array(AiProposal),
});

const SYSTEM_PROMPT = `You match resume text spans to a candidate's published RepoWiki pages.
Rules:
1. NEVER rewrite or paraphrase text. Every matchedText MUST be an exact, verbatim substring of the span's text.
2. Every targetUrl MUST be copied verbatim from the provided catalog (profileUrl, project url, or feature url).
3. Prefer deep feature URLs (/wiki/<featureId>/) for technical bullets describing a specific feature or subsystem, project root URLs for project headings/titles, and profileUrl for the candidate's name in the header.
4. Only include high or medium confidence matches. Omit weak or speculative matches.
5. Do not emit overlapping matches within the same span.`;

const STOP_WORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "built",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "using",
  "with",
]);

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findCaseInsensitiveSubstring(haystack: string, needle: string): string | null {
  if (needle.trim().length < 3) return null;
  const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(needle)}(?![A-Za-z0-9])`, "i");
  const match = re.exec(haystack);
  return match?.[0] ?? null;
}

/** Find the shortest verbatim phrase in `spanText` covering at least two distinctive tokens. */
function findFeaturePhrase(
  spanText: string,
  featureTitle: string,
  featureId: string,
): string | null {
  const direct = findCaseInsensitiveSubstring(spanText, featureTitle);
  if (direct !== null) return direct;

  const idWords = featureId.replace(/[-_]+/g, " ");
  const fromId = findCaseInsensitiveSubstring(spanText, idWords);
  if (fromId !== null) return fromId;

  const tokens = [
    ...new Set(
      `${featureTitle} ${idWords}`
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
    ),
  ];
  if (tokens.length < 2) return null;

  const hits: { start: number; end: number; token: string }[] = [];
  for (const token of tokens) {
    const re = new RegExp(`(?<![A-Za-z0-9])${escapeRegex(token)}[a-z]*(?![A-Za-z0-9])`, "i");
    const m = re.exec(spanText);
    if (m !== null && m.index !== undefined) {
      hits.push({ start: m.index, end: m.index + m[0].length, token });
    }
  }
  if (hits.length < 2) return null;

  hits.sort((a, b) => a.start - b.start);
  // Look for a compact cluster of at least 2 distinct feature keywords within 48 characters.
  for (let i = 0; i < hits.length; i++) {
    const first = hits[i];
    if (!first) continue;
    let bestEnd = first.end;
    let count = 1;
    for (let j = i + 1; j < hits.length; j++) {
      const next = hits[j];
      if (!next) continue;
      if (next.end - first.start <= 48) {
        bestEnd = Math.max(bestEnd, next.end);
        count++;
      }
    }
    if (count >= 2) {
      const phrase = spanText.slice(first.start, bestEnd).trim();
      if (phrase.length >= 5) return phrase;
    }
  }
  return null;
}

/**
 * Deterministic verbatim matcher for tests, `pnpm hosted:demo`, and the interactive sample sandbox
 * (AC-3.1..AC-3.3). Never calls network or LLM.
 */
export function deterministicMatchSpans(input: {
  format: ResumeFormat;
  spans: readonly ResumeSpan[];
  catalog: ResumeCatalog;
  needsHyperref?: boolean;
}): ResumeLinkPlan {
  const raw: ProposedLink[] = [];
  let linkSeq = 0;

  // Match header display name once in the first 3 spans.
  for (const span of input.spans.slice(0, 3)) {
    const matchedName = findCaseInsensitiveSubstring(span.text, input.catalog.displayName);
    if (matchedName !== null) {
      raw.push({
        id: `link-${++linkSeq}`,
        spanId: span.id,
        matchedText: matchedName,
        targetUrl: input.catalog.profileUrl,
        targetKind: "profile",
        targetTitle: `${input.catalog.displayName} · RepoWiki`,
        targetSummary: `Published RepoWiki profile for ${input.catalog.displayName}.`,
        confidence: "high",
        reason: "Links your resume header directly to your RepoWiki profile.",
        enabled: true,
      });
      break;
    }
  }

  for (const span of input.spans) {
    // 1. Project-level matches (title or slug)
    for (const project of input.catalog.projects) {
      const matchedProject =
        findCaseInsensitiveSubstring(span.text, project.title) ??
        findCaseInsensitiveSubstring(span.text, project.slug);
      if (matchedProject !== null) {
        raw.push({
          id: `link-${++linkSeq}`,
          spanId: span.id,
          matchedText: matchedProject,
          targetUrl: project.url,
          targetKind: "project",
          targetTitle: project.title,
          targetSummary: project.summary,
          confidence: "high",
          reason: `Matches your published RepoWiki project "${project.title}".`,
          enabled: true,
        });
      }

      // 2. Deep feature-level matches (/wiki/<featureId>/)
      for (const feature of project.features) {
        const phrase = findFeaturePhrase(span.text, feature.title, feature.id);
        if (phrase !== null) {
          const exactTitle =
            phrase.toLowerCase() === feature.title.toLowerCase() ||
            phrase.toLowerCase().includes(feature.id.replace(/-/g, " ").toLowerCase());
          raw.push({
            id: `link-${++linkSeq}`,
            spanId: span.id,
            matchedText: phrase,
            targetUrl: feature.url,
            targetKind: "feature",
            targetTitle: `${project.title} · ${feature.title}`,
            targetSummary: feature.summary,
            confidence: exactTitle ? "high" : "medium",
            reason: `Deep-links directly to the "${feature.title}" wiki article in ${project.title}.`,
            enabled: true,
          });
        }
      }
    }
  }

  return sanitizeLinkPlan({
    format: input.format,
    links: raw,
    spans: input.spans,
    catalog: input.catalog,
    needsHyperref: input.needsHyperref ?? false,
  });
}

/**
 * Match extracted resume spans against a RepoWiki catalog using the provided `@repowiki/llm`
 * `Provider`, or the deterministic matcher when no live provider is configured (`demo` / tests).
 */
export async function matchResumeSpans(input: {
  format: ResumeFormat;
  spans: readonly ResumeSpan[];
  catalog: ResumeCatalog;
  needsHyperref?: boolean;
  provider?: Provider | null;
}): Promise<ResumeLinkPlan> {
  if (input.spans.length === 0 || input.catalog.projects.length === 0) {
    return sanitizeLinkPlan({
      format: input.format,
      links: [],
      spans: input.spans,
      catalog: input.catalog,
      needsHyperref: input.needsHyperref ?? false,
    });
  }

  if (input.provider === undefined || input.provider === null) {
    return deterministicMatchSpans(input);
  }

  const catalogPayload = {
    profileUrl: input.catalog.profileUrl,
    displayName: input.catalog.displayName,
    projects: input.catalog.projects.map((p) => ({
      title: p.title,
      slug: p.slug,
      url: p.url,
      summary: p.summary,
      technologies: p.technologies,
      features: p.features.map((f) => ({
        id: f.id,
        title: f.title,
        url: f.url,
        summary: f.summary,
      })),
    })),
  };

  const spanPayload = input.spans.map((s) => ({ id: s.id, text: s.text }));

  const response = await input.provider.generate({
    purpose: "write",
    system: SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: JSON.stringify({ catalog: catalogPayload, spans: spanPayload }),
      },
    ],
    schema: AiMatchResponse,
    maxTokens: 2048,
  });

  const proposed: ProposedLink[] = response.output.matches.map((m, idx) => ({
    id: `link-${idx + 1}`,
    spanId: m.spanId,
    matchedText: m.matchedText,
    targetUrl: m.targetUrl,
    targetKind: "project",
    targetTitle: "RepoWiki",
    targetSummary: "",
    confidence: m.confidence,
    reason: m.reason,
    enabled: true,
  }));

  return sanitizeLinkPlan({
    format: input.format,
    links: proposed,
    spans: input.spans,
    catalog: input.catalog,
    needsHyperref: input.needsHyperref ?? false,
  });
}

/** Build a live `@repowiki/llm` Provider when Anthropic is configured, else null (demo/dev fallback). */
export function resumeProviderFor(deps: Deps): Provider | null {
  if (deps.config.mode === "demo" || deps.anthropic.key === null) return null;
  return createClaudeProvider({
    models: DEFAULT_MODELS,
    ledger: createLedger(),
    runId: deps.newId(),
    apiKey: deps.anthropic.key,
    fetch: deps.anthropic.fetch,
  });
}

function stripWikiMarkup(text: string): string {
  return text
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, (_, label: string) => label.replace(/^wp:/, ""))
    .replace(/\s+/g, " ")
    .trim();
}

/** Build the signed-in user's published RepoWiki catalog from Postgres + stored `export.json` (AC-3.1). */
export async function buildUserCatalog(
  deps: Deps,
  account: Account,
  handle: string,
): Promise<ResumeCatalog> {
  const owned = await projectsOf(deps.db, account.id);
  const published = owned.filter((p) => p.state === "published");
  const projects: CatalogProject[] = [];
  const decoder = new TextDecoder();

  for (const project of published) {
    const version = await versionOf(deps.db, project.id, project.currentVersion);
    const revision = await latestRevision(deps.db, project.id);
    const entry = version === null ? null : await storedEntry(deps.objects, version.siteKey);
    const baseProjectUrl = projectUrl(deps.config.publicOrigin, handle, project.slug);

    const features: CatalogProject["features"] = [];
    if (revision !== null) {
      const generation = await generationById(deps.db, revision.generationId);
      const storedExport =
        generation === null ? null : await deps.objects.get(generation.exportKey);
      if (storedExport !== null) {
        const parsed = WikiExport.safeParse(JSON.parse(decoder.decode(storedExport.body)));
        if (parsed.success) {
          const manifestById = new Map(parsed.data.manifest.features.map((f) => [f.id, f]));
          for (const page of parsed.data.pages) {
            const meta = manifestById.get(page.featureId);
            const lead = page.sections.find((s) => s.key === "lead") ?? page.sections[0];
            const summaryText = stripWikiMarkup(
              lead?.claims.map((c) => c.text).join(" ") ?? `Feature ${page.featureId}`,
            );
            features.push({
              id: page.featureId,
              title: meta?.title ?? page.featureId,
              summary: summaryText.slice(0, 600),
              url: `${baseProjectUrl}wiki/${page.featureId}/`,
            });
          }
        }
      }
    }

    projects.push({
      slug: project.slug,
      title: entry?.title ?? project.slug,
      summary: (entry?.lead ?? `RepoWiki documentation for ${project.slug}.`).slice(0, 800),
      url: baseProjectUrl,
      technologies: (entry?.facts.languages.map((l) => l.name) ?? []).slice(0, 30),
      features,
    });
  }

  return {
    handle,
    displayName: account.displayName,
    profileUrl: profileUrl(deps.config.publicOrigin, handle),
    projects,
  };
}
