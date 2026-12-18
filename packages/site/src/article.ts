import { claimAnchor, contributorsOf, type Revision, type SectionKey } from "@repowiki/core";
import { formatDate, formatNumber, shortSha, writtenFrom } from "./format.ts";
import { type ArticleInflight, IN_PROGRESS_ANCHOR } from "./inflight-article.ts";
import { escapeHtml, renderInline } from "./inline.ts";
import { featureLink, type SiteModel } from "./model.ts";
import { inlineOptions } from "./preview.ts";
import { backlinksHtml, citationHtml, collectReferences, markersHtml } from "./references.ts";
import { ARTICLE_LAYOUTS, sectionHtml } from "./section-layout.ts";
import { peopleFeatureUrl, personUrl, withBase } from "./urls.ts";

export const SECTION_TITLES: Record<Exclude<SectionKey, "lead">, string> = {
  overview: "Overview",
  "how-it-works": "How it works",
  "data-flow": "Data flow",
  results: "Results",
  history: "History",
  "known-limitations": "Known limitations",
};

export const SCREENSHOTS_ANCHOR = "in-the-running-app";

export const STALE_NOTICE = "This section may be out of date.";

export interface SectionView {
  anchor: string;
  /** Plain text: emit with `{}` in Astro. */
  title: string;
  /** Trusted HTML built by the site's renderers: emit with `set:html`. */
  html: string;
  stale: boolean;
}

/**
 * Everything the article template prints. Each text field is either plain text (emit it with
 * `{}`, so Astro escapes it) or trusted HTML built here from escaped parts (emit it with
 * `set:html`). Never swap the two.
 */
export interface ArticleView {
  featureId: string;
  /** Plain text. */
  title: string;
  /** Trusted HTML. Banner above the article (retired feature, old revision, or both), or null. */
  notice: string | null;
  /** Trusted HTML. */
  leadHtml: string;
  leadStale: boolean;
  /**
   * Mermaid source, drawn at the top of Data flow, or after the lead when there is no such
   * section. Model text: pass it to `<Diagram>`, which prints it as escaped text inside
   * `<pre class="mermaid">`. Never `set:html`, and never given to Mermaid's `click` or links.
   */
  diagram: string | null;
  /**
   * Screenshots of the running app that show this feature (ADR-0024), each a captioned image the
   * build copied beside the pages. `caption` and `alt` are plain text; `src` is under the base.
   */
  figures: { src: string; caption: string; alt: string; width: number; height: number }[];
  /** Plain text titles. */
  toc: { anchor: string; title: string }[];
  sections: SectionView[];
  /** Plain text titles. */
  seeAlso: { href: string; title: string }[];
  /** Trusted HTML in both `html` and `backlinks`. */
  references: { n: number; html: string; backlinks: string }[];
  /** `label` is plain text; `html` is trusted HTML. */
  /** `ignore` keeps a computed row out of search (R23's Main contributors). */
  infobox: { label: string; html: string; ignore?: boolean }[];
  /** Trusted HTML: who wrote the page, from which commit and when, and what was checked. */
  lastEdited: string;
  /** The work in flight on a current active article (spec v2 #9 §6.2); absent otherwise. */
  inflight?: ArticleInflight;
}

/**
 * A claim's HTML in its anchor, `<span class="claim" id="claim-<id>">` (spec v2 #4 R17), so a
 * link to `#claim-<id>` lands on it and `:target` highlights it. An id claimAnchor refuses, or
 * one `used` already holds (a page anchors each id once), leaves the claim unwrapped.
 */
export function anchoredClaim(claimId: string, html: string, used: Set<string>): string {
  const anchor = claimAnchor(claimId);
  if (anchor === null || used.has(anchor)) return html;
  used.add(anchor);
  return `<span class="claim" id="${anchor}">${html}</span>`;
}

/**
 * Everything the article template prints, computed from one revision; `inflight` (a current
 * article's only) adds its claims' markers, its In progress section and its Contents entry.
 */
export function articleView(
  site: SiteModel,
  revision: Revision,
  inflight: ArticleInflight | null = null,
): ArticleView {
  const feature = site.features.get(revision.featureId);
  const title = feature?.title ?? revision.featureId;
  const refs = collectReferences(revision);
  const links = inlineOptions(site);

  const stale = new Set<string>();
  for (const section of revision.sections) {
    for (const claim of section.claims) if (claim.staleSince !== null) stale.add(claim.id);
  }
  const anchored = new Set<string>();
  type RevisionClaim = Revision["sections"][number]["claims"][number];
  const claimHtml = (claim: RevisionClaim): string =>
    anchoredClaim(
      claim.id,
      renderInline(claim.text, links) +
        markersHtml(refs.markers.get(claim.id) ?? []) +
        (inflight?.markers.get(claim.id) ?? ""),
      anchored,
    );
  // The lead stays one inline run: it sits in `<p class="lead">` and on the Main Page.
  const lead = revision.sections.find((section) => section.key === "lead")?.claims ?? [];
  const leadHtml = lead.map(claimHtml).join(" ");
  const sections: SectionView[] = revision.sections.flatMap((section) =>
    section.key === "lead"
      ? []
      : [
          {
            anchor: section.key,
            title: SECTION_TITLES[section.key],
            html: sectionHtml(ARTICLE_LAYOUTS[section.key], section.claims, claimHtml),
            stale: section.claims.some((claim) => stale.has(claim.id)),
          },
        ],
  );
  const seeAlso = revision.seeAlso.flatMap((id) => {
    const target = featureLink(site, id);
    return target === null ? [] : [target];
  });
  const references = refs.notes.map((note) => ({
    n: note.n,
    html: citationHtml(note.citation, site.repoUrl),
    backlinks: backlinksHtml(note),
  }));
  const figures = (site.wiki.screenshots?.byFeature[revision.featureId] ?? []).map((shot) => ({
    src: withBase(`/${shot.file}`),
    caption: shot.caption,
    alt: `Screenshot of ${title}: ${shot.route}`,
    width: shot.width,
    height: shot.height,
  }));
  const toc = [
    ...(figures.length > 0 ? [{ anchor: SCREENSHOTS_ANCHOR, title: "In the running app" }] : []),
    ...sections.map(({ anchor, title }) => ({ anchor, title })),
    ...(inflight === null ? [] : [{ anchor: IN_PROGRESS_ANCHOR, title: "In progress" }]),
    ...(seeAlso.length > 0 ? [{ anchor: "see-also", title: "See also" }] : []),
    ...(references.length > 0 ? [{ anchor: "references", title: "References" }] : []),
  ];

  const retire = feature?.lineage.find((event) => event.kind === "retire");
  const notice =
    feature?.status.kind === "retired"
      ? `This feature was retired${retire === undefined ? "" : ` at commit <code>${shortSha(retire.sha)}</code>`}. The article describes it as of its last revision.`
      : null;

  return {
    featureId: revision.featureId,
    title,
    notice,
    leadHtml,
    leadStale: lead.some(
      (claim) => stale.has(claim.id) || claim.supports.some((id) => stale.has(id)),
    ),
    diagram: revision.diagram,
    figures,
    toc,
    sections,
    seeAlso,
    references,
    infobox: infoboxRows(site, revision, feature?.aliases ?? []),
    lastEdited: writtenFrom(revisionHtml(site, revision), revision.commitDate),
    ...(inflight === null ? {} : { inflight }),
  };
}

/** "<sha>" (linked to the repo when there is one), then " (PR #n)" when the revision has one. */
export function revisionHtml(site: SiteModel, revision: Pick<Revision, "sha" | "pr">): string {
  const sha = `<code>${shortSha(revision.sha)}</code>`;
  const linked =
    site.repoUrl === null
      ? sha
      : `<a class="external" href="${escapeHtml(`${site.repoUrl}/commit/${revision.sha}`)}">${sha}</a>`;
  return revision.pr === null ? linked : `${linked} (PR #${revision.pr})`;
}

/**
 * Whether an alias is a name a reader says, not code: one with a path, file, call or underscore,
 * or a single word with a capital inside (`ArenaMain`), is shown as code in its own row.
 */
const spokenAlias = (alias: string): boolean =>
  !/[/_.()]/.test(alias) && (/\s/.test(alias) || !/[a-z][A-Z]/.test(alias));

function infoboxRows(
  site: SiteModel,
  revision: Revision,
  aliases: readonly string[],
): ArticleView["infobox"] {
  const box = revision.infobox;
  const rows = [
    { label: "Also known as", html: aliases.filter(spokenAlias).map(escapeHtml).join(", ") },
    {
      label: "Names in the code",
      html: aliases
        .filter((a) => !spokenAlias(a))
        .map((a) => `<code>${escapeHtml(a)}</code>`)
        .join(", "),
    },
    { label: "Files", html: formatNumber(box.files) },
    { label: "Lines of code", html: formatNumber(box.loc) },
    { label: "Languages", html: box.languages.map(escapeHtml).join(", ") },
    {
      label: "Entry points",
      html: box.entryPoints.map((p) => `<code>${escapeHtml(p)}</code>`).join("<br>"),
    },
    { label: "First commit", html: formatDate(box.firstCommitDate) },
    { label: "Last commit", html: formatDate(box.lastCommitDate) },
    ...mainContributors(site, revision.featureId),
    { label: "Revision", html: revisionHtml(site, revision) },
  ];
  return rows.filter((row) => row.html !== "");
}

/**
 * R23's computed Main contributors row: the five people with the most current lines in the
 * feature, with their shares, and "and N more" leading to the People index's part for it. None
 * without People or with no blamed lines; kept out of search, so a name finds the person's page.
 */
function mainContributors(site: SiteModel, featureId: string): ArticleView["infobox"] {
  const { contributors, more } = contributorsOf(site.wiki.people, featureId, 5);
  if (contributors.length === 0) return [];
  const links = contributors.map(
    (c) =>
      `<a href="${escapeHtml(personUrl(c.id))}">${escapeHtml(c.name)}</a> (${(c.share * 100).toFixed(c.share < 0.1 ? 1 : 0)}%)`,
  );
  if (more > 0)
    links.push(
      `<a href="${escapeHtml(peopleFeatureUrl(featureId))}">and ${formatNumber(more)} more</a>`,
    );
  return [{ label: "Main contributors", html: links.join(", "), ignore: true }];
}
