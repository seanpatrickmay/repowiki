/**
 * External CSS and client script for `/resume` (ADR-0016 strict CSP: zero inline JS/CSS).
 * Served from `appOrigin` under `default-src 'self'`.
 */
export const RESUME_STYLE_PATH = "/_app/resume.css";
export const RESUME_SCRIPT_PATH = "/_app/resume.js";

export const RESUME_STYLE = `
body{overflow-x:clip}
#resume-app{min-width:0;max-width:100%}
.resume-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:1rem;margin-bottom:1.25rem}
.resume-head h1{margin:.2rem 0 .35rem}
.resume-eyebrow{font-size:.75rem;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
.resume-pills{display:flex;flex-wrap:wrap;gap:.5rem;margin-top:.5rem}
.r-pill{display:inline-flex;align-items:center;gap:.35rem;font-size:.8rem;font-weight:600;padding:.2rem .65rem;border-radius:999px;border:1px solid var(--line);background:var(--bg);color:var(--fg)}
.r-pill.pro{border-color:#7c3aed;color:#7c3aed}
.r-pill.high{border-color:#15803d;color:#15803d}
.r-pill.medium{border-color:#a16207;color:#a16207}
.r-pill.sample{border-color:var(--accent);color:var(--accent)}
@media(prefers-color-scheme:dark){
  .r-pill.pro{border-color:#bc8cff;color:#bc8cff}
  .r-pill.high{border-color:#3fb950;color:#3fb950}
  .r-pill.medium{border-color:#d29922;color:#d29922}
}

.resume-controls{display:grid;grid-template-columns:minmax(0,1fr);gap:1rem;margin:1rem 0 1.25rem;min-width:0}
.upload-box{border:1.5px dashed var(--line);border-radius:10px;padding:1rem;display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;min-width:0;max-width:100%}
.upload-box.dragover{border-color:var(--accent)}
.upload-row{display:flex;flex-wrap:wrap;gap:.65rem;align-items:center;min-width:0;max-width:100%}
.upload-row input[type=file]{width:100%;max-width:100%;min-width:0;flex:1 1 12rem;padding:.4rem .5rem;font-size:.88rem;overflow:hidden;text-overflow:ellipsis}
.upload-row button{max-width:100%;white-space:normal;text-align:center}
.sample-bar{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center;padding-top:.65rem;border-top:1px solid var(--line);min-width:0;max-width:100%}
.sample-bar .muted{font-size:.88rem;margin:0;width:100%;max-width:100%;overflow-wrap:anywhere}
.sample-bar button{max-width:100%;white-space:normal}

.resume-grid{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,.95fr);gap:1.25rem;align-items:start}
@media(max-width:820px){.resume-grid{grid-template-columns:minmax(0,1fr)}}

.panel{border:1px solid var(--line);border-radius:10px;padding:1rem;min-width:0}
.panel-head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:.5rem;margin-bottom:.75rem;padding-bottom:.5rem;border-bottom:1px solid var(--line)}
.panel-head h2{margin:0;font-size:1.05rem}

.link-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem}
.link-item{border:1px solid var(--line);border-radius:8px;padding:.75rem;display:grid;grid-template-columns:minmax(0,1fr);gap:.45rem;min-width:0}
.link-item.off{opacity:.55}
.link-top{display:flex;justify-content:space-between;align-items:flex-start;gap:.5rem}
.link-check{display:flex;align-items:flex-start;gap:.5rem;font-weight:600;margin:0;cursor:pointer}
.link-check input{margin-top:.25rem;width:auto}
.link-quote{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.84rem;background:rgba(11,92,173,.1);border-bottom:2px solid var(--accent);padding:.05rem .35rem;border-radius:4px}
.link-meta{font-size:.84rem;color:var(--muted);margin:0}
.link-target-row{display:grid;gap:.25rem}
.link-target-row label{margin:0;font-size:.78rem;color:var(--muted);font-weight:600}
.link-target-row select{font-size:.85rem;padding:.35rem .5rem}

.preview-paper{border:1px solid var(--line);border-radius:8px;padding:1rem 1.15rem;background:var(--bg);font-size:.92rem;line-height:1.55;display:grid;grid-template-columns:minmax(0,1fr);gap:.45rem;min-width:0}
.preview-line{margin:0;overflow-wrap:anywhere}
.preview-line.heading{font-weight:700;font-size:1rem}
.preview-hl{background:rgba(11,92,173,.14);border-bottom:2px solid var(--accent);padding:.05rem .25rem;border-radius:3px;color:var(--accent);text-decoration:none;font-weight:600}
.preview-hl:hover{text-decoration:underline}

.diff-box{margin:0;padding:.85rem;border:1px solid var(--line);border-radius:8px;overflow-x:auto;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;word-break:break-word}
.diff-line{display:block;padding:0 .35rem;border-radius:2px}
.diff-add{background:rgba(22,163,74,.14);color:#14532d}
.diff-del{background:rgba(220,38,38,.12);color:#7f1d1d}
.diff-hunk{color:var(--accent);font-weight:600}
@media(prefers-color-scheme:dark){
  .diff-add{background:rgba(63,185,80,.16);color:#aff5b4}
  .diff-del{background:rgba(248,81,73,.15);color:#ffdcd7}
}

.export-bar{margin-top:1rem;padding-top:.85rem;border-top:1px solid var(--line);display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;justify-content:space-between}
.export-opts{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;font-size:.88rem}
.export-opts label{display:inline-flex;align-items:center;gap:.4rem;margin:0;font-weight:500}
.export-opts select{width:auto;padding:.3rem .5rem;font-size:.86rem}
.export-actions{display:flex;flex-wrap:wrap;gap:.5rem;align-items:center}
.btn-link{display:inline-block;padding:.5rem 1rem;border-radius:6px;border:1px solid var(--accent);background:var(--accent);color:#fff;font-weight:600;text-decoration:none}
.btn-link.secondary{background:transparent;color:var(--accent)}
.status-banner{padding:.65rem .85rem;border-radius:8px;border:1px solid var(--line);margin:.75rem 0;font-size:.9rem}
.status-banner.error{border-color:#dc2626;color:#b91c1c}
@media(prefers-color-scheme:dark){.status-banner.error{border-color:#f85149;color:#ffa198}}
.hidden{display:none}
`;

export const RESUME_SCRIPT = `(() => {
  const root = document.getElementById("resume-app");
  if (!root) return;

  const stateEl = document.getElementById("resume-initial-state");
  let state = null;
  if (stateEl && stateEl.dataset.json) {
    try { state = JSON.parse(stateEl.dataset.json); } catch { state = null; }
  }

  const csrf = root.dataset.csrf || "";
  const canExport = root.dataset.canExport === "true";
  const isSignedIn = root.dataset.signedIn === "true";

  const fileInput = document.getElementById("resume-file");
  const uploadForm = document.getElementById("resume-upload-form");
  const dropZone = document.getElementById("resume-dropzone");
  const sampleTexBtn = document.getElementById("btn-sample-tex");
  const samplePdfBtn = document.getElementById("btn-sample-pdf");
  const statusEl = document.getElementById("resume-status");
  const workspaceEl = document.getElementById("resume-workspace");
  const linkListEl = document.getElementById("resume-link-list");
  const linkCountEl = document.getElementById("resume-link-count");
  const previewTitleEl = document.getElementById("resume-preview-title");
  const previewPaperEl = document.getElementById("resume-preview-paper");
  const diffWrapEl = document.getElementById("resume-diff-wrap");
  const diffPreEl = document.getElementById("resume-diff-pre");
  const hyperrefWrapEl = document.getElementById("opt-hyperref-wrap");
  const hyperrefCheckEl = document.getElementById("opt-hyperref");
  const pdfStyleWrapEl = document.getElementById("opt-pdf-style-wrap");
  const pdfStyleSelectEl = document.getElementById("opt-pdf-style");
  const exportBtn = document.getElementById("btn-export");
  const copyTexBtn = document.getElementById("btn-copy-tex");
  const upgradeLink = document.getElementById("link-upgrade");

  let uploadedBase64 = state && state.contentBase64 ? state.contentBase64 : "";

  function setStatus(msg, isError) {
    if (!statusEl) return;
    if (!msg) {
      statusEl.className = "status-banner hidden";
      statusEl.textContent = "";
      return;
    }
    statusEl.className = isError ? "status-banner error" : "status-banner";
    statusEl.textContent = msg;
  }

  function escapeHtml(s) {
    return String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function allTargets(catalog) {
    const out = [];
    if (!catalog) return out;
    out.push({ url: catalog.profileUrl, label: catalog.displayName + " (Profile)" });
    for (const p of catalog.projects || []) {
      out.push({ url: p.url, label: p.title + " (Project)" });
      for (const f of p.features || []) {
        out.push({ url: f.url, label: p.title + " / " + f.title + " (Feature)" });
      }
    }
    return out;
  }

  function renderHighlightedLine(text, linksForSpan) {
    const enabled = linksForSpan.filter((l) => l.enabled);
    if (enabled.length === 0) return escapeHtml(text);
    const hits = [];
    for (const l of enabled) {
      const idx = text.indexOf(l.matchedText);
      if (idx !== -1) hits.push({ start: idx, end: idx + l.matchedText.length, link: l });
    }
    hits.sort((a, b) => a.start - b.start);
    let out = "";
    let cursor = 0;
    for (const h of hits) {
      if (h.start < cursor) continue;
      out += escapeHtml(text.slice(cursor, h.start));
      out += '<a class="preview-hl" href="' + escapeHtml(h.link.targetUrl) + '" target="_blank" rel="noopener" title="' + escapeHtml(h.link.targetTitle) + '">' + escapeHtml(text.slice(h.start, h.end)) + "</a>";
      cursor = h.end;
    }
    out += escapeHtml(text.slice(cursor));
    return out;
  }

  function computeClientTexDiff(source, spans, links, addHyperref) {
    const bySpan = new Map(spans.map((s) => [s.id, s]));
    const reps = [];
    for (const l of links) {
      if (!l.enabled) continue;
      const sp = bySpan.get(l.spanId);
      if (!sp) continue;
      const slice = source.slice(sp.startOffset, sp.endOffset);
      const rel = slice.indexOf(l.matchedText);
      if (rel === -1) continue;
      const start = sp.startOffset + rel;
      const end = start + l.matchedText.length;
      if (reps.some((r) => start < r.end && end > r.start)) continue;
      reps.push({ start, end, text: "\\\\href{" + l.targetUrl + "}{" + l.matchedText + "}" });
    }
    reps.sort((a, b) => b.start - a.start);
    let patched = source;
    for (const r of reps) {
      patched = patched.slice(0, r.start) + r.text + patched.slice(r.end);
    }
    if (addHyperref && reps.length > 0 && !/\\\\usepackage(?:\\[[^\\]]*\\])?\\{[^}]*hyperref[^}]*\\}/.test(patched)) {
      const idx = patched.indexOf("\\\\begin{document}");
      if (idx !== -1) {
        patched = patched.slice(0, idx) + "\\\\usepackage{hyperref}\\n" + patched.slice(idx);
      }
    }
    const a = source.split("\\n");
    const b = patched.split("\\n");
    const lines = ["--- a/" + (state.filename || "resume.tex"), "+++ b/" + (state.filename || "resume.tex")];
    const max = Math.max(a.length, b.length);
    for (let i = 0; i < max; i++) {
      if (a[i] !== b[i]) {
        if (a[i] !== undefined) lines.push("-" + a[i]);
        if (b[i] !== undefined) lines.push("+" + b[i]);
      }
    }
    return { patched, diff: lines.length > 2 ? lines.join("\\n") : "" };
  }

  function renderDiffHtml(diffText) {
    if (!diffText) return '<span class="muted">No links enabled. Toggle a match on the left to preview the LaTeX diff.</span>';
    return diffText
      .split("\\n")
      .map((line) => {
        let cls = "diff-line";
        if (line.startsWith("+") && !line.startsWith("+++")) cls += " diff-add";
        else if (line.startsWith("-") && !line.startsWith("---")) cls += " diff-del";
        else if (line.startsWith("@@")) cls += " diff-hunk";
        return '<span class="' + cls + '">' + escapeHtml(line) + "</span>";
      })
      .join("");
  }

  function render() {
    if (!state || !workspaceEl) return;
    workspaceEl.classList.remove("hidden");

    const links = state.plan.links || [];
    const spans = state.spans || [];
    const targets = allTargets(state.catalog);
    const enabledCount = links.filter((l) => l.enabled).length;

    if (linkCountEl) {
      linkCountEl.textContent = enabledCount + " of " + links.length + " links active";
    }

    if (linkListEl) {
      if (links.length === 0) {
        linkListEl.innerHTML = '<li class="muted">No matching projects or features found for this resume yet.</li>';
      } else {
        linkListEl.innerHTML = links
          .map((link, idx) => {
            const opts = targets
              .map(
                (t) =>
                  '<option value="' +
                  escapeHtml(t.url) +
                  '"' +
                  (t.url === link.targetUrl ? " selected" : "") +
                  ">" +
                  escapeHtml(t.label) +
                  "</option>",
              )
              .join("");
            const confClass = link.confidence === "high" ? "r-pill high" : "r-pill medium";
            return (
              '<li class="link-item' +
              (link.enabled ? "" : " off") +
              '">' +
              '<div class="link-top">' +
              '<label class="link-check"><input type="checkbox" data-toggle-idx="' +
              idx +
              '"' +
              (link.enabled ? " checked" : "") +
              '><span><span class="link-quote">' +
              escapeHtml(link.matchedText) +
              "</span></span></label>" +
              '<span class="' +
              confClass +
              '">' +
              escapeHtml(link.confidence) +
              "</span></div>" +
              '<p class="link-meta">' +
              escapeHtml(link.reason) +
              "</p>" +
              '<div class="link-target-row"><label for="target-' +
              idx +
              '">Target RepoWiki page</label>' +
              '<select id="target-' +
              idx +
              '" data-target-idx="' +
              idx +
              '">' +
              opts +
              "</select></div></li>"
            );
          })
          .join("");
      }
    }

    // Visual preview paper
    if (previewTitleEl) {
      previewTitleEl.textContent =
        state.format === "tex"
          ? "LaTeX Preview (" + state.filename + ")"
          : "PDF Clickable Overlay Preview (" + state.filename + ")";
    }

    if (previewPaperEl) {
      const linksBySpan = new Map();
      for (const l of links) {
        const arr = linksBySpan.get(l.spanId) || [];
        arr.push(l);
        linksBySpan.set(l.spanId, arr);
      }
      previewPaperEl.innerHTML = spans
        .map((sp, i) => {
          const cls = i === 0 ? "preview-line heading" : "preview-line";
          return '<p class="' + cls + '">' + renderHighlightedLine(sp.text, linksBySpan.get(sp.id) || []) + "</p>";
        })
        .join("");
    }

    // Format-specific options & diff
    if (state.format === "tex") {
      if (hyperrefWrapEl) hyperrefWrapEl.classList.remove("hidden");
      if (pdfStyleWrapEl) pdfStyleWrapEl.classList.add("hidden");
      if (diffWrapEl && diffPreEl) {
        diffWrapEl.classList.remove("hidden");
        const addHyp = hyperrefCheckEl ? hyperrefCheckEl.checked : Boolean(state.plan.needsHyperref);
        if (state.rawTex) {
          const computed = computeClientTexDiff(state.rawTex, spans, links, addHyp);
          state.latestPatchedTex = computed.patched;
          diffPreEl.innerHTML = renderDiffHtml(computed.diff);
        } else {
          diffPreEl.innerHTML = renderDiffHtml(state.diff || "");
        }
      }
    } else {
      if (hyperrefWrapEl) hyperrefWrapEl.classList.add("hidden");
      if (pdfStyleWrapEl) pdfStyleWrapEl.classList.remove("hidden");
      if (diffWrapEl) diffWrapEl.classList.add("hidden");
    }

    // Export gating display
    const exportAllowed = canExport && !state.isSample;
    if (exportBtn) {
      exportBtn.classList.toggle("hidden", !exportAllowed);
      exportBtn.textContent =
        state.format === "pdf" ? "Download linked PDF" : "Download patched .tex";
    }
    if (copyTexBtn) {
      copyTexBtn.classList.toggle("hidden", !(exportAllowed && state.format === "tex"));
    }
    if (upgradeLink) {
      upgradeLink.classList.toggle("hidden", exportAllowed);
      if (!isSignedIn) {
        upgradeLink.href = "/auth/github";
        upgradeLink.textContent = "Sign in with GitHub to link your resume";
      } else if (state.isSample) {
        upgradeLink.href = canExport ? "/resume" : "/billing";
        upgradeLink.textContent = canExport
          ? "Upload your own resume above to export"
          : "Upgrade to Pro to export linked PDF / .tex";
      } else {
        upgradeLink.href = "/billing";
        upgradeLink.textContent = "Upgrade to Pro to export ($5/mo or $15/4mo)";
      }
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || "");
        const comma = res.indexOf(",");
        resolve(comma === -1 ? res : res.slice(comma + 1));
      };
      reader.onerror = () => reject(new Error("Could not read file."));
      reader.readAsDataURL(file);
    });
  }

  async function runMatch(payload) {
    setStatus("Matching resume against RepoWiki catalog...", false);
    try {
      const resp = await fetch("/resume/match", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await resp.json().catch(() => null);
      if (!resp.ok || !data || !data.ok) {
        const msg = (data && data.message) || "Could not match resume (" + resp.status + ").";
        setStatus(msg, true);
        return;
      }
      state = data;
      uploadedBase64 = payload.contentBase64 || data.contentBase64 || "";
      if (hyperrefCheckEl) hyperrefCheckEl.checked = Boolean(data.plan && data.plan.needsHyperref);
      setStatus(
        data.isSample
          ? "Sample sandbox loaded: toggle links or swap target pages below."
          : "Matched " + data.plan.links.length + " verbatim links. Files are processed in memory and never stored.",
        false,
      );
      render();
    } catch {
      setStatus("Network error while matching resume.", true);
    }
  }

  async function handleFile(file) {
    if (!file) return;
    const lower = file.name.toLowerCase();
    const format = lower.endsWith(".tex") ? "tex" : lower.endsWith(".pdf") ? "pdf" : null;
    if (!format) {
      setStatus("Upload a .pdf (up to 2 MB) or .tex (up to 200 KB) resume.", true);
      return;
    }
    const max = format === "pdf" ? 2 * 1024 * 1024 : 200 * 1024;
    if (file.size > max) {
      setStatus(
        format === "pdf" ? "PDF exceeds the 2 MB limit." : "LaTeX file exceeds the 200 KB limit.",
        true,
      );
      return;
    }
    const contentBase64 = await fileToBase64(file);
    await runMatch({
      format,
      filename: file.name,
      contentBase64,
      csrf,
      sample: !isSignedIn,
    });
  }

  if (uploadForm && fileInput) {
    uploadForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        setStatus("Choose a .pdf or .tex file first.", true);
        return;
      }
      await handleFile(file);
    });
  }

  if (dropZone && fileInput) {
    dropZone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropZone.classList.add("dragover");
    });
    dropZone.addEventListener("dragleave", () => dropZone.classList.remove("dragover"));
    dropZone.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropZone.classList.remove("dragover");
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) await handleFile(file);
    });
  }

  if (sampleTexBtn) {
    sampleTexBtn.addEventListener("click", () => {
      void runMatch({ format: "tex", filename: "jordan-avery-resume.tex", sample: true, csrf });
    });
  }

  if (samplePdfBtn) {
    samplePdfBtn.addEventListener("click", () => {
      void runMatch({ format: "pdf", filename: "jordan-avery-resume.pdf", sample: true, csrf });
    });
  }

  if (linkListEl) {
    linkListEl.addEventListener("change", (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement) || !state) return;
      if (target instanceof HTMLInputElement && target.dataset.toggleIdx !== undefined) {
        const idx = Number(target.dataset.toggleIdx);
        if (state.plan.links[idx]) {
          state.plan.links[idx].enabled = target.checked;
          render();
        }
      } else if (target instanceof HTMLSelectElement && target.dataset.targetIdx !== undefined) {
        const idx = Number(target.dataset.targetIdx);
        const link = state.plan.links[idx];
        if (link) {
          link.targetUrl = target.value;
          const label = target.options[target.selectedIndex]?.textContent || link.targetTitle;
          link.targetTitle = label;
          render();
        }
      }
    });
  }

  if (hyperrefCheckEl) {
    hyperrefCheckEl.addEventListener("change", () => render());
  }

  if (copyTexBtn) {
    copyTexBtn.addEventListener("click", async () => {
      if (!state || !state.latestPatchedTex) return;
      try {
        await navigator.clipboard.writeText(state.latestPatchedTex);
        setStatus("Patched LaTeX copied to clipboard.", false);
      } catch {
        setStatus("Clipboard access denied; use Download patched .tex instead.", true);
      }
    });
  }

  if (exportBtn) {
    exportBtn.addEventListener("click", async () => {
      if (!state || !uploadedBase64) return;
      setStatus("Generating linked resume...", false);
      try {
        const resp = await fetch("/resume/export", {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            format: state.format,
            filename: state.filename,
            contentBase64: uploadedBase64,
            links: state.plan.links,
            addHyperref: hyperrefCheckEl ? hyperrefCheckEl.checked : true,
            linkStyle: pdfStyleSelectEl ? pdfStyleSelectEl.value : "none",
            csrf,
          }),
        });
        if (!resp.ok) {
          const err = await resp.json().catch(() => null);
          if (resp.status === 402 && err && err.billingUrl) {
            window.location.href = err.billingUrl;
            return;
          }
          setStatus((err && err.message) || "Export failed (" + resp.status + ").", true);
          return;
        }
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        const base = (state.filename || "resume").replace(/\\.(pdf|tex)$/i, "");
        a.href = url;
        a.download = base + "-linked." + state.format;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        setStatus("Downloaded " + a.download + ". Nothing was saved on our servers.", false);
      } catch {
        setStatus("Network error during export.", true);
      }
    });
  }

  if (state) render();
})();
`;
