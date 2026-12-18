import { MAX_SCREENSHOTS_PER_FEATURE, SCREENSHOT_CAPTION_MAX_LENGTH } from "@repowiki/core";

/** A feature as the wiki generator knows it: the same ids and titles the manifest carries. */
export interface FeatureInput {
  id: string;
  title: string;
  /** Aliases and other words that name the feature (member-file names, glossary terms). */
  words: string[];
}

/** A page of the running app, as discovered by the crawler. */
export interface PageInfo {
  route: string;
  title: string;
  headings: string[];
  /** Words for what the page visibly contains (code blocks, highlighting), beyond its headings. */
  signals?: string[];
}

export interface ShotPlan {
  featureId: string;
  route: string;
  caption: string;
  score: number;
}

const STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "that",
  "this",
  "your",
  "are",
  "its",
  "app",
  "page",
  "pages",
  "view",
  "views",
  "feature",
  "features",
  "index",
  "html",
  "using",
  "use",
]);

/** Lowercase words of three or more letters, crudely singularised so "cards" matches "card". */
export function tokens(text: string): string[] {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    out.add(raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
  }
  return [...out];
}

/**
 * How well a page shows a feature: route words count most, then the title, then headings.
 * `distinct` is how many different feature words the page mentions at all.
 */
export function scorePage(
  feature: FeatureInput,
  page: PageInfo,
): { score: number; distinct: number } {
  const wanted = new Set([...tokens(feature.title), ...feature.words.flatMap(tokens)]);
  if (wanted.size === 0) return { score: 0, distinct: 0 };
  const matched = new Set<string>();
  const hits = (text: string) => {
    const found = tokens(text).filter((t) => wanted.has(t));
    for (const t of found) matched.add(t);
    return found.length;
  };
  const score =
    hits(page.route) * 3 +
    hits(page.title) * 2 +
    hits(page.headings.join(" ")) +
    hits((page.signals ?? []).join(" "));
  return { score, distinct: matched.size };
}

export function captionFor(feature: FeatureInput, page: PageInfo): string {
  const shown = page.headings[0] ?? page.title;
  const label = shown && shown.toLowerCase() !== feature.title.toLowerCase() ? `, “${shown}”` : "";
  const text = `${feature.title}${label}: the running app at ${page.route}`;
  return text.length > SCREENSHOT_CAPTION_MAX_LENGTH
    ? `${text.slice(0, SCREENSHOT_CAPTION_MAX_LENGTH - 1)}…`
    : text;
}

/**
 * Choose which page to capture for which feature. Deterministic: every page goes to the one
 * feature it matches best (ties to the earlier feature), and a feature keeps its best pages.
 */
export function planShots(
  features: readonly FeatureInput[],
  pages: readonly PageInfo[],
  options: { perFeature?: number; minScore?: number } = {},
): ShotPlan[] {
  const perFeature = Math.min(options.perFeature ?? 2, MAX_SCREENSHOTS_PER_FEATURE);
  const minScore = options.minScore ?? 2;
  const chosen = new Map<string, (ShotPlan & { distinct: number })[]>();
  for (const page of pages) {
    let best: { feature: FeatureInput; score: number; distinct: number } | null = null;
    for (const feature of features) {
      const { score, distinct } = scorePage(feature, page);
      if (score >= minScore && (best === null || score > best.score)) {
        best = { feature, score, distinct };
      }
    }
    if (best === null) continue;
    const list = chosen.get(best.feature.id) ?? [];
    list.push({
      featureId: best.feature.id,
      route: page.route,
      caption: captionFor(best.feature, page),
      score: best.score,
      distinct: best.distinct,
    });
    chosen.set(best.feature.id, list);
  }
  const byBest = (a: ShotPlan, b: ShotPlan) => b.score - a.score || a.route.localeCompare(b.route);
  // Coverage first: a feature left without a page may take one from a feature that has spare
  // pages (the donor always keeps its best), so a broad feature does not starve a narrow one.
  for (const feature of features) {
    if ((chosen.get(feature.id) ?? []).length > 0) continue;
    let pick: { page: PageInfo; score: number; distinct: number; owner: string } | null = null;
    for (const page of pages) {
      const { score, distinct } = scorePage(feature, page);
      if (score < minScore || (pick !== null && score <= pick.score)) continue;
      const owner = [...chosen].find(([, list]) => list.some((c) => c.route === page.route));
      if (!owner || owner[1].length < 2) continue;
      if ([...owner[1]].sort(byBest)[0]?.route === page.route) continue;
      pick = { page, score, distinct, owner: owner[0] };
    }
    if (pick === null) continue;
    chosen.set(
      pick.owner,
      (chosen.get(pick.owner) ?? []).filter((c) => c.route !== pick.page.route),
    );
    chosen.set(feature.id, [
      {
        featureId: feature.id,
        route: pick.page.route,
        caption: captionFor(feature, pick.page),
        score: pick.score,
        distinct: pick.distinct,
      },
    ]);
  }
  const plan: ShotPlan[] = [];
  for (const feature of features) {
    const list = (chosen.get(feature.id) ?? []).sort(
      (a, b) => b.score - a.score || a.route.localeCompare(b.route),
    );
    // The best page is enough on one match; a further page must match two different words, so a
    // single shared word ("click") does not pull a neighbour's page in.
    list.forEach((shot, index) => {
      if (index < perFeature && (index === 0 || shot.distinct >= 2)) {
        plan.push({
          featureId: shot.featureId,
          route: shot.route,
          caption: shot.caption,
          score: shot.score,
        });
      }
    });
  }
  return plan;
}

/** `/auth/login?next=1` → `auth-login-next-1`: a stable file name for a route. */
export function routeSlug(route: string): string {
  const slug = route
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug === "" ? "home" : slug;
}

/**
 * `routeSlug`, made unique within `taken` (and added to it): `/` and `/home` both slug to `home`,
 * so the second becomes `home-2` instead of overwriting the first image.
 */
export function uniqueSlug(route: string, taken: Set<string>): string {
  const base = routeSlug(route);
  let slug = base;
  for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
  taken.add(slug);
  return slug;
}
