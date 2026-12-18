import type { Revision } from "@repowiki/core";
import { type ArticleView, articleView, SCREENSHOTS_ANCHOR } from "./article.ts";
import { type DiffRow, revisionDiff } from "./diff.ts";
import { formatDate, formatNumber, shortSha } from "./format.ts";
import { escapeHtml } from "./inline.ts";
import { hasArticleRoute, type SiteModel } from "./model.ts";
import { articleUrl, diffUrl, historyUrl, oldRevisionUrl } from "./urls.ts";

export interface HistoryRow {
  n: number;
  date: string;
  oldHref: string;
  /** Diff against the previous revision; null for the first. */
  diffHref: string | null;
  /** Trusted HTML: "update (PR #88)" with links when the repo URL is known. */
  summaryHtml: string;
  /** Trusted HTML: the short sha, linked to the commit when the repo URL is known. */
  commitHtml: string;
  /** Plain text. */
  cost: string;
}

/** True when /wiki/<id>/history/ exists: the feature has revisions and a page to go back to. */
export function hasHistory(site: SiteModel, id: string): boolean {
  return (site.history.get(id)?.length ?? 0) > 0 && hasArticleRoute(site, id);
}

/** The "View history" link for /wiki/<slug>/, or null when there is no history page to link. */
export function historyHref(site: SiteModel, slug: string): string | null {
  return hasHistory(site, slug) ? historyUrl(slug) : null;
}

/** "View history" rows, newest first. Dates are commit dates (spec §5 rule 5). */
export function historyRows(site: SiteModel, featureId: string): HistoryRow[] {
  const revisions = site.history.get(featureId) ?? [];
  return revisions
    .map((revision, index) => {
      const n = index + 1;
      return {
        n,
        date: formatDate(revision.commitDate),
        oldHref: oldRevisionUrl(featureId, n),
        diffHref: n === 1 ? null : diffUrl(featureId, n),
        summaryHtml: summaryHtml(site, revision),
        commitHtml: commitHtml(site, revision),
        cost: `${revision.model}, ${formatNumber(revision.tokens.in)} in / ${formatNumber(revision.tokens.out)} out tokens`,
      };
    })
    .reverse();
}

export interface HistoryPage {
  /** Plain text. */
  title: string;
  rows: HistoryRow[];
}

/** Everything /wiki/<id>/history/ prints. */
export function historyPage(site: SiteModel, featureId: string): HistoryPage {
  return {
    title: site.features.get(featureId)?.title ?? featureId,
    rows: historyRows(site, featureId),
  };
}

/** One page per revision of every feature that has a history page. n is 1-based, oldest first. */
export function oldRevisionRoutes(site: SiteModel): { featureId: string; n: number }[] {
  return [...site.history.entries()].flatMap(([featureId, revisions]) =>
    hasHistory(site, featureId) ? revisions.map((_, index) => ({ featureId, n: index + 1 })) : [],
  );
}

/**
 * The article view of revision n of a feature. The old-revision notice comes first; a retired
 * feature keeps its retired banner after it.
 */
export function oldRevisionView(site: SiteModel, featureId: string, n: number): ArticleView {
  const revision = site.history.get(featureId)?.[n - 1];
  if (revision === undefined) throw new Error(`no revision ${n} of ${featureId}`);
  const view = articleView(site, revision);
  const notice = oldRevisionNotice(site, revision);
  return {
    ...view,
    // The screenshots show today's app, not this revision.
    figures: [],
    toc: view.toc.filter((entry) => entry.anchor !== SCREENSHOTS_ANCHOR),
    // Main contributors are today's people: a past view shows none (the Task 35 ruling).
    infobox: view.infobox.filter((row) => row.label !== "Main contributors"),
    notice: view.notice === null ? notice : `${notice}<br>${view.notice}`,
  };
}

/** One diff page per revision after the first, for every feature that has a history page. */
export function diffRoutes(site: SiteModel): { featureId: string; n: number }[] {
  return oldRevisionRoutes(site).filter(({ n }) => n >= 2);
}

export interface DiffViewRow {
  kind: DiffRow["kind"];
  /** Marker shown in the margin; hidden from assistive technology. */
  sign: string;
  /** Visually hidden text that says what the row is, for assistive technology. */
  label: string;
  /** Trusted HTML built by the diff renderer, which escapes the claim text. */
  html: string;
}

export interface DiffView {
  /** Plain text. */
  title: string;
  /** Trusted HTML: link and commit of the older revision. */
  beforeHtml: string;
  /** Trusted HTML: link and commit of the newer revision. */
  afterHtml: string;
  sections: { title: string; rows: DiffViewRow[] }[];
}

const ROW_MARKS: Record<DiffRow["kind"], { sign: string; label: string }> = {
  context: { sign: "", label: "Unchanged" },
  removed: { sign: "-", label: "Removed" },
  added: { sign: "+", label: "Added" },
  changed: { sign: "~", label: "Changed" },
};

/** Everything /wiki/<id>/diff/<n>/ prints: revision n against revision n - 1. */
export function diffView(site: SiteModel, featureId: string, n: number): DiffView {
  const revisions = site.history.get(featureId) ?? [];
  const before = n >= 2 ? revisions[n - 2] : undefined;
  const after = n >= 2 ? revisions[n - 1] : undefined;
  if (before === undefined || after === undefined) {
    throw new Error(`no revision ${n} to diff of ${featureId}`);
  }
  return {
    title: site.features.get(featureId)?.title ?? featureId,
    beforeHtml: revisionLabelHtml(site, before, n - 1),
    afterHtml: revisionLabelHtml(site, after, n),
    sections: revisionDiff(before, after).map((section) => ({
      title: section.title,
      rows: section.rows.map((row) => ({ ...row, ...ROW_MARKS[row.kind] })),
    })),
  };
}

function commitHtml(site: SiteModel, revision: Revision): string {
  const sha = `<code>${shortSha(revision.sha)}</code>`;
  return site.repoUrl === null
    ? sha
    : `<a class="external" href="${escapeHtml(`${site.repoUrl}/commit/${revision.sha}`)}">${sha}</a>`;
}

function summaryHtml(site: SiteModel, revision: Revision): string {
  const reason = escapeHtml(revision.reason);
  if (revision.pr === null) return reason;
  const pr =
    site.repoUrl === null
      ? `PR #${revision.pr}`
      : `<a class="external" href="${escapeHtml(`${site.repoUrl}/pull/${revision.pr}`)}">PR #${revision.pr}</a>`;
  return `${reason} (${pr})`;
}

/** Banner for /wiki/<id>/history/<n>/. Trusted HTML. */
export function oldRevisionNotice(site: SiteModel, revision: Revision): string {
  const current = site.pages.get(revision.featureId)?.id === revision.id;
  const when = `as of ${formatDate(revision.commitDate)} (commit ${commitHtml(site, revision)})`;
  return current
    ? `This is the current revision of this page, ${when}.`
    : `This is an old revision of this page, ${when}. It may differ significantly from the <a href="${articleUrl(revision.featureId)}">current revision</a>.`;
}

/** "Revision as of 10 March 2026 (commit bbbbbbb)" linking to that revision's page. */
export function revisionLabelHtml(site: SiteModel, revision: Revision, n: number): string {
  return `<a href="${oldRevisionUrl(revision.featureId, n)}">Revision as of ${formatDate(revision.commitDate)}</a> (commit ${commitHtml(site, revision)})`;
}
