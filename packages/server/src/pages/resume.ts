import type {
  Plan,
  ProposedLink,
  ResumeCatalog,
  ResumeLinkPlan,
  ResumeSpan,
} from "@repowiki/hosted";
import { escapeHtml as e, type PageSession, page } from "./layout.ts";
import { RESUME_SCRIPT_PATH, RESUME_STYLE_PATH } from "./resume-assets.ts";

export interface ResumeInitialState {
  ok: true;
  format: "pdf" | "tex";
  filename: string;
  plan: ResumeLinkPlan;
  spans: ResumeSpan[];
  catalog: ResumeCatalog;
  diff?: string;
  rawTex?: string;
  isSample: boolean;
  canExport: boolean;
  remainingFreeToday: number | null;
}

export interface ResumePageView {
  session: PageSession | null;
  plan: Plan | null;
  remainingFreeToday: number | null;
  publishedProjectsCount: number;
  initial: ResumeInitialState | null;
}

function allTargets(catalog: ResumeCatalog): { url: string; label: string }[] {
  const targets: { url: string; label: string }[] = [
    { url: catalog.profileUrl, label: `${catalog.displayName} (Profile)` },
  ];
  for (const project of catalog.projects) {
    targets.push({ url: project.url, label: `${project.title} (Project)` });
    for (const feature of project.features) {
      targets.push({ url: feature.url, label: `${project.title} / ${feature.title} (Feature)` });
    }
  }
  return targets;
}

function renderHighlightedLine(text: string, links: readonly ProposedLink[]): string {
  const active = links.filter((l) => l.enabled);
  if (active.length === 0) return e(text);
  const hits: { start: number; end: number; link: ProposedLink }[] = [];
  for (const link of active) {
    const start = text.indexOf(link.matchedText);
    if (start !== -1) hits.push({ start, end: start + link.matchedText.length, link });
  }
  hits.sort((a, b) => a.start - b.start);
  let out = "";
  let cursor = 0;
  for (const hit of hits) {
    if (hit.start < cursor) continue;
    out += e(text.slice(cursor, hit.start));
    out += `<a class="preview-hl" href="${e(hit.link.targetUrl)}" target="_blank" rel="noopener" title="${e(hit.link.targetTitle)}">${e(text.slice(hit.start, hit.end))}</a>`;
    cursor = hit.end;
  }
  out += e(text.slice(cursor));
  return out;
}

function renderDiffLines(diff: string): string {
  if (!diff) {
    return `<span class="muted">No links enabled. Toggle a match on the left to preview the LaTeX diff.</span>`;
  }
  return diff
    .split("\n")
    .map((line) => {
      let cls = "diff-line";
      if (line.startsWith("+") && !line.startsWith("+++")) cls += " diff-add";
      else if (line.startsWith("-") && !line.startsWith("---")) cls += " diff-del";
      else if (line.startsWith("@@")) cls += " diff-hunk";
      return `<span class="${cls}">${e(line)}</span>`;
    })
    .join("");
}

function renderLinksList(initial: ResumeInitialState | null): string {
  if (initial === null || initial.plan.links.length === 0) {
    return `<li class="muted">Upload a resume or load a sample above to see matched RepoWiki links.</li>`;
  }
  const targets = allTargets(initial.catalog);
  return initial.plan.links
    .map((link, idx) => {
      const options = targets
        .map(
          (t) =>
            `<option value="${e(t.url)}"${t.url === link.targetUrl ? " selected" : ""}>${e(t.label)}</option>`,
        )
        .join("");
      const confClass = link.confidence === "high" ? "r-pill high" : "r-pill medium";
      return `<li class="link-item${link.enabled ? "" : " off"}"><div class="link-top"><label class="link-check"><input type="checkbox" data-toggle-idx="${idx}"${link.enabled ? " checked" : ""}><span><span class="link-quote">${e(link.matchedText)}</span></span></label><span class="${confClass}">${e(link.confidence)}</span></div><p class="link-meta">${e(link.reason)}</p><div class="link-target-row"><label for="target-${idx}">Target RepoWiki page</label><select id="target-${idx}" data-target-idx="${idx}">${options}</select></div></li>`;
    })
    .join("");
}

function renderPreviewPaper(initial: ResumeInitialState | null): string {
  if (initial === null) return "";
  const bySpan = new Map<string, ProposedLink[]>();
  for (const link of initial.plan.links) {
    const list = bySpan.get(link.spanId) ?? [];
    list.push(link);
    bySpan.set(link.spanId, list);
  }
  return initial.spans
    .map((span, i) => {
      const cls = i === 0 ? "preview-line heading" : "preview-line";
      return `<p class="${cls}">${renderHighlightedLine(span.text, bySpan.get(span.id) ?? [])}</p>`;
    })
    .join("");
}

/** Interactive Resume Auto-Linker page (`GET /resume`), zero inline CSS/JS (ADR-0016). */
export function resumePage(view: ResumePageView): string {
  const isPro = view.plan === "pro";
  const isSignedIn = view.session !== null;
  const planPill = !isSignedIn
    ? `<span class="r-pill sample">Interactive Sample Sandbox</span>`
    : isPro
      ? `<span class="r-pill pro">Pro · Unlimited Previews &amp; Export</span>`
      : `<span class="r-pill">Free · ${view.remainingFreeToday ?? 0} of 3 previews left today</span>`;

  const catalogNote = !isSignedIn
    ? `Exploring Jordan Avery's sample catalog (3 projects, 4 deep wiki features). Sign in with GitHub to link against your own published RepoWiki pages.`
    : view.publishedProjectsCount === 0
      ? `You have no published RepoWiki projects yet. Preview the Auto-Linker using Jordan Avery's sample resume below, or publish a project from your dashboard first.`
      : `Matching against your ${view.publishedProjectsCount} published RepoWiki project${view.publishedProjectsCount === 1 ? "" : "s"} and their feature articles.`;

  const initial = view.initial;
  const enabledCount = initial?.plan.links.filter((l) => l.enabled).length ?? 0;
  const totalCount = initial?.plan.links.length ?? 0;
  const showTex = initial === null || initial.format === "tex";
  const exportAllowed = isPro && initial !== null && !initial.isSample;
  const upgradeHref = !isSignedIn ? "/auth/github" : "/billing";
  const upgradeText = !isSignedIn
    ? "Sign in with GitHub to link your resume"
    : isPro
      ? "Upload your own resume above to export"
      : "Upgrade to Pro to export ($5/mo or $15/4mo)";

  const initialJson =
    initial === null
      ? ""
      : `<div id="resume-initial-state" class="hidden" data-json="${e(JSON.stringify(initial))}"></div>`;

  const body = `<div id="resume-app" data-csrf="${e(view.session?.csrf ?? "")}" data-can-export="${isPro ? "true" : "false"}" data-signed-in="${isSignedIn ? "true" : "false"}">
<section class="resume-head">
  <div>
    <span class="resume-eyebrow">RepoWiki Pro · Resume Auto-Linker</span>
    <h1>Auto-link your PDF or LaTeX resume</h1>
    <p class="muted">${e(catalogNote)}</p>
    <div class="resume-pills">
      ${planPill}
      <span class="r-pill">PDF &le; 2 MB · .tex &le; 200 KB</span>
      <span class="r-pill">Zero retention (in-memory only)</span>
    </div>
  </div>
</section>

<section class="resume-controls">
  <div id="resume-dropzone" class="upload-box">
    <form id="resume-upload-form" class="upload-row" method="post" action="/resume/match">
      <input id="resume-file" type="file" name="resume" accept=".pdf,.tex,application/pdf,text/plain">
      <button type="submit">${isSignedIn ? "Match my resume" : "Match uploaded file (sample catalog)"}</button>
    </form>
    <div class="sample-bar">
      <p class="muted">No resume handy? Try Jordan Avery's 1-page resume:</p>
      <button id="btn-sample-tex" type="button" class="secondary">Sample LaTeX (.tex)</button>
      <button id="btn-sample-pdf" type="button" class="secondary">Sample PDF (.pdf)</button>
    </div>
  </div>
  <div id="resume-status" class="status-banner${initial?.isSample ? "" : " hidden"}">${
    initial?.isSample
      ? "Showing Jordan Avery's sample resume matched against the /example RepoWiki catalog. Toggle links or swap target pages below."
      : ""
  }</div>
</section>

<section id="resume-workspace" class="resume-grid${initial === null ? " hidden" : ""}">
  <div class="panel">
    <div class="panel-head">
      <h2>Matched RepoWiki Links</h2>
      <span id="resume-link-count" class="muted">${enabledCount} of ${totalCount} links active</span>
    </div>
    <p class="muted">RepoWiki never rewrites resume wording. Every link attaches strictly to verbatim text.</p>
    <ul id="resume-link-list" class="link-list">${renderLinksList(initial)}</ul>
  </div>

  <div class="panel">
    <div class="panel-head">
      <h2 id="resume-preview-title">${
        initial === null
          ? "Preview"
          : initial.format === "tex"
            ? `LaTeX Preview (${e(initial.filename)})`
            : `PDF Clickable Overlay Preview (${e(initial.filename)})`
      }</h2>
      <span class="r-pill high">Zero layout shift</span>
    </div>
    <div id="resume-preview-paper" class="preview-paper">${renderPreviewPaper(initial)}</div>

    <div id="resume-diff-wrap" class="${showTex ? "" : "hidden"}">
      <h3>Unified LaTeX Diff</h3>
      <pre id="resume-diff-pre" class="diff-box">${renderDiffLines(initial?.diff ?? "")}</pre>
    </div>

    <div class="export-bar">
      <div class="export-opts">
        <label id="opt-hyperref-wrap" class="${showTex ? "" : "hidden"}"><input id="opt-hyperref" type="checkbox"${initial?.plan.needsHyperref ? " checked" : ""}> Add <code>\\usepackage{hyperref}</code> if missing</label>
        <label id="opt-pdf-style-wrap" class="${showTex ? "hidden" : ""}">PDF link style
          <select id="opt-pdf-style">
            <option value="none">None (clean print)</option>
            <option value="underline">Subtle dotted underline</option>
          </select>
        </label>
      </div>
      <div class="export-actions">
        <button id="btn-copy-tex" type="button" class="secondary${exportAllowed && showTex ? "" : " hidden"}">Copy patched .tex</button>
        <button id="btn-export" type="button" class="${exportAllowed ? "" : " hidden"}">${showTex ? "Download patched .tex" : "Download linked PDF"}</button>
        <a id="link-upgrade" class="btn-link${exportAllowed ? " hidden" : ""}" href="${e(upgradeHref)}">${e(upgradeText)}</a>
      </div>
    </div>
  </div>
</section>
${initialJson}
</div>`;

  return page({
    title: "Resume Auto-Linker",
    head: `<link rel="stylesheet" href="${RESUME_STYLE_PATH}"><script src="${RESUME_SCRIPT_PATH}" defer></script>`,
    body,
    session: view.session,
  });
}
