import type { ProposedLink, TexSpan } from "@repowiki/hosted";

export interface TexParseResult {
  spans: TexSpan[];
  hasHyperref: boolean;
  bodyStart: number;
  bodyEnd: number;
}

export interface TexPatchResult {
  patched: string;
  appliedCount: number;
  hyperrefAdded: boolean;
  diff: string;
}

/** Commands whose entire argument list must never be scanned or wrapped in `\href`. */
const SKIP_ALL_ARGS: ReadonlyMap<string, number> = new Map([
  ["href", 2],
  ["url", 1],
  ["hyperref", 1],
  ["begin", 1],
  ["end", 1],
  ["label", 1],
  ["ref", 1],
  ["pageref", 1],
  ["cite", 1],
  ["input", 1],
  ["include", 1],
  ["includegraphics", 1],
  ["usepackage", 1],
  ["documentclass", 1],
  ["vspace", 1],
  ["hspace", 1],
  ["setlength", 2],
  ["addtolength", 2],
  ["definecolor", 3],
  ["color", 1],
  ["pagestyle", 1],
  ["thispagestyle", 1],
  ["faIcon", 1],
  ["newcommand", 2],
  ["renewcommand", 2],
  ["def", 1],
]);

/** Commands where only the first mandatory `{...}` argument is non-prose (e.g. `\textcolor{blue}{Text}`). */
const SKIP_FIRST_ARG: ReadonlySet<string> = new Set(["textcolor", "colorbox"]);

const MATH_ENVS: ReadonlySet<string> = new Set([
  "math",
  "displaymath",
  "equation",
  "equation*",
  "align",
  "align*",
  "gather",
  "gather*",
]);

function isEscaped(src: string, idx: number): boolean {
  let slashes = 0;
  for (let i = idx - 1; i >= 0 && src[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

function skipWhitespace(src: string, idx: number, end: number): number {
  let i = idx;
  while (i < end && (src[i] === " " || src[i] === "\t" || src[i] === "\r" || src[i] === "\n")) i++;
  return i;
}

/** Advance past a balanced `{...}` or `[...]` group starting at `idx`. */
function skipBalanced(src: string, idx: number, end: number, open: string, close: string): number {
  if (idx >= end || src[idx] !== open) return idx;
  let depth = 0;
  for (let i = idx; i < end; i++) {
    const ch = src[i];
    if (ch === "%" && !isEscaped(src, i)) {
      while (i < end && src[i] !== "\n") i++;
      continue;
    }
    if (ch === open && !isEscaped(src, i)) {
      depth++;
    } else if (ch === close && !isEscaped(src, i)) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return end;
}

/** Strip unescaped `%` comments from a slice of LaTeX source. */
function stripComments(src: string): string {
  return src
    .split("\n")
    .map((line) => {
      for (let i = 0; i < line.length; i++) {
        if (line[i] === "%" && !isEscaped(line, i)) return line.slice(0, i);
      }
      return line;
    })
    .join("\n");
}

/** Locate the character offsets of the document body (between `\begin{document}` and `\end{document}`). */
function findDocumentBounds(src: string): {
  preambleEnd: number;
  bodyStart: number;
  bodyEnd: number;
} {
  let i = 0;
  let preambleEnd = 0;
  let bodyStart = 0;
  let bodyEnd = src.length;
  const beginTag = "\\begin{document}";
  const endTag = "\\end{document}";

  while (i < src.length) {
    if (src[i] === "%" && !isEscaped(src, i)) {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (bodyStart === 0 && src.startsWith(beginTag, i) && !isEscaped(src, i)) {
      preambleEnd = i;
      bodyStart = i + beginTag.length;
      i = bodyStart;
      continue;
    }
    if (bodyStart > 0 && src.startsWith(endTag, i) && !isEscaped(src, i)) {
      bodyEnd = i;
      break;
    }
    i++;
  }
  return { preambleEnd, bodyStart, bodyEnd };
}

/** Whether the preamble already loads the `hyperref` package (AC-1.2). */
export function hasHyperref(source: string): boolean {
  const { preambleEnd } = findDocumentBounds(source);
  const preamble = stripComments(preambleEnd > 0 ? source.slice(0, preambleEnd) : source);
  const pkgRegex = /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]+)\}/g;
  for (const match of preamble.matchAll(pkgRegex)) {
    const names = (match[1] ?? "").split(",").map((name) => name.trim());
    if (names.includes("hyperref")) return true;
  }
  return false;
}

function lineAt(lineStarts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((lineStarts[mid] ?? 0) <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

/**
 * Scan a LaTeX resume and extract link-safe prose spans (AC-1.1).
 * Skips preamble, `%` comments, math spans, existing `\href`/`\url`, and non-prose macros.
 */
export function parseTexSpans(source: string): TexParseResult {
  const { bodyStart, bodyEnd } = findDocumentBounds(source);
  const hyperref = hasHyperref(source);

  const lineStarts: number[] = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === "\n") lineStarts.push(i + 1);
  }

  const spans: TexSpan[] = [];
  let spanCount = 0;
  let runStart = -1;

  const flush = (runEnd: number) => {
    if (runStart === -1 || runEnd <= runStart) {
      runStart = -1;
      return;
    }
    let s = runStart;
    let e = runEnd;
    while (s < e && /\s/.test(source[s] ?? "")) s++;
    while (e > s && /\s/.test(source[e - 1] ?? "")) e--;
    const text = source.slice(s, e);
    if (text.length >= 2 && /[A-Za-z0-9]/.test(text)) {
      spans.push({
        id: `tex-${++spanCount}`,
        kind: "tex",
        line: lineAt(lineStarts, s),
        startOffset: s,
        endOffset: e,
        text,
      });
    }
    runStart = -1;
  };

  let i = bodyStart;
  while (i < bodyEnd) {
    const ch = source[i] ?? "";

    // Comment to end of line
    if (ch === "%" && !isEscaped(source, i)) {
      flush(i);
      while (i < bodyEnd && source[i] !== "\n") i++;
      continue;
    }

    // Newline breaks spans cleanly per line
    if (ch === "\n") {
      flush(i);
      i++;
      continue;
    }

    // Inline or display math: $...$ or $$...$$
    if (ch === "$" && !isEscaped(source, i)) {
      flush(i);
      const isDouble = source[i + 1] === "$";
      i += isDouble ? 2 : 1;
      while (i < bodyEnd) {
        if (source[i] === "$" && !isEscaped(source, i)) {
          if (isDouble) {
            if (source[i + 1] === "$") {
              i += 2;
              break;
            }
          } else {
            i++;
            break;
          }
        }
        i++;
      }
      continue;
    }

    // Braces separate text runs so injected \href never crosses brace boundaries
    if ((ch === "{" || ch === "}") && !isEscaped(source, i)) {
      flush(i);
      i++;
      continue;
    }

    // Backslash command or escaped character
    if (ch === "\\") {
      const next = source[i + 1] ?? "";
      // Display/inline math \( ... \) and \[ ... \]
      if (next === "(" || next === "[") {
        flush(i);
        const closer = next === "(" ? "\\)" : "\\]";
        const closeAt = source.indexOf(closer, i + 2);
        i = closeAt === -1 || closeAt >= bodyEnd ? bodyEnd : closeAt + 2;
        continue;
      }

      // Escaped prose characters (\&, \%, \_, \#, \$) stay inside the prose span
      if ("&%_#$".includes(next)) {
        if (runStart === -1) runStart = i;
        i += 2;
        continue;
      }

      // Line break \\ or other single-char symbol command
      if (!/[A-Za-z]/.test(next)) {
        flush(i);
        i += next === "" ? 1 : 2;
        continue;
      }

      // Named macro \commandName[*]
      flush(i);
      let j = i + 1;
      while (j < bodyEnd && /[A-Za-z]/.test(source[j] ?? "")) j++;
      const cmd = source.slice(i + 1, j);
      if (source[j] === "*") j++;

      // Math environments: \begin{equation}...\end{equation}
      if (cmd === "begin") {
        const afterWs = skipWhitespace(source, j, bodyEnd);
        if (source[afterWs] === "{") {
          const closeBrace = skipBalanced(source, afterWs, bodyEnd, "{", "}");
          const env = source.slice(afterWs + 1, closeBrace - 1).trim();
          if (MATH_ENVS.has(env)) {
            const endMarker = `\\end{${env}}`;
            const endAt = source.indexOf(endMarker, closeBrace);
            i = endAt === -1 || endAt >= bodyEnd ? bodyEnd : endAt + endMarker.length;
            continue;
          }
          // Skip optional environment parameters like \begin{itemize}[leftmargin=0.15in]
          let afterEnv = skipWhitespace(source, closeBrace, bodyEnd);
          while (afterEnv < bodyEnd && source[afterEnv] === "[") {
            afterEnv = skipBalanced(source, afterEnv, bodyEnd, "[", "]");
            afterEnv = skipWhitespace(source, afterEnv, bodyEnd);
          }
          i = afterEnv;
          continue;
        }
      }

      const skipCount = SKIP_ALL_ARGS.get(cmd);
      if (skipCount !== undefined) {
        let cur = skipWhitespace(source, j, bodyEnd);
        // Optional [...] arguments before mandatory args
        while (cur < bodyEnd && source[cur] === "[") {
          cur = skipBalanced(source, cur, bodyEnd, "[", "]");
          cur = skipWhitespace(source, cur, bodyEnd);
        }
        for (let a = 0; a < skipCount; a++) {
          cur = skipWhitespace(source, cur, bodyEnd);
          while (cur < bodyEnd && source[cur] === "[") {
            cur = skipBalanced(source, cur, bodyEnd, "[", "]");
            cur = skipWhitespace(source, cur, bodyEnd);
          }
          if (source[cur] === "{") {
            cur = skipBalanced(source, cur, bodyEnd, "{", "}");
          } else {
            break;
          }
        }
        i = cur;
        continue;
      }

      if (SKIP_FIRST_ARG.has(cmd)) {
        let cur = skipWhitespace(source, j, bodyEnd);
        if (source[cur] === "[") {
          cur = skipBalanced(source, cur, bodyEnd, "[", "]");
          cur = skipWhitespace(source, cur, bodyEnd);
        }
        if (source[cur] === "{") {
          cur = skipBalanced(source, cur, bodyEnd, "{", "}");
        }
        i = cur;
        continue;
      }

      // Skip optional [...] arguments on ordinary formatting macros like \item[...]
      let cur = j;
      if (source[cur] === "[") {
        cur = skipBalanced(source, cur, bodyEnd, "[", "]");
      }
      i = cur;
      continue;
    }

    if (runStart === -1) runStart = i;
    i++;
  }

  flush(bodyEnd);
  return { spans, hasHyperref: hyperref, bodyStart, bodyEnd };
}

function escapeTexUrl(url: string): string {
  return url.replaceAll("%", "\\%").replaceAll("#", "\\#");
}

/** Insert `\usepackage{hyperref}` right before `\begin{document}` when missing. */
function injectHyperrefPackage(source: string): { patched: string; added: boolean } {
  if (hasHyperref(source)) return { patched: source, added: false };
  const { preambleEnd } = findDocumentBounds(source);
  if (preambleEnd === 0) {
    return { patched: `\\usepackage{hyperref}\n${source}`, added: true };
  }
  const before = source.slice(0, preambleEnd);
  const after = source.slice(preambleEnd);
  const prefix = before.endsWith("\n") ? before : `${before}\n`;
  return { patched: `${prefix}\\usepackage{hyperref}\n${after}`, added: true };
}

/**
 * Apply enabled links to a `.tex` resume without altering any prose outside `\href{url}{verbatim}`
 * (AC-1.1..AC-1.3). Returns patched source and line-by-line unified diff.
 */
export function applyTexLinks(
  source: string,
  spans: readonly TexSpan[],
  links: readonly ProposedLink[],
  options: { addHyperref?: boolean; filename?: string } = {},
): TexPatchResult {
  const bySpan = new Map(spans.map((s) => [s.id, s]));
  const replacements: { start: number; end: number; replacement: string }[] = [];

  for (const link of links) {
    if (!link.enabled) continue;
    const span = bySpan.get(link.spanId);
    if (span === undefined) continue;
    const slice = source.slice(span.startOffset, span.endOffset);
    if (slice !== span.text) continue;
    const rel = slice.indexOf(link.matchedText);
    if (rel === -1) continue;
    const start = span.startOffset + rel;
    const end = start + link.matchedText.length;
    if (replacements.some((r) => start < r.end && end > r.start)) continue;
    replacements.push({
      start,
      end,
      replacement: `\\href{${escapeTexUrl(link.targetUrl)}}{${link.matchedText}}`,
    });
  }

  // Apply in reverse offset order so earlier offsets stay exact.
  replacements.sort((a, b) => b.start - a.start);
  let patched = source;
  for (const rep of replacements) {
    patched = `${patched.slice(0, rep.start)}${rep.replacement}${patched.slice(rep.end)}`;
  }

  let hyperrefAdded = false;
  if (options.addHyperref !== false && replacements.length > 0 && !hasHyperref(patched)) {
    const result = injectHyperrefPackage(patched);
    patched = result.patched;
    hyperrefAdded = result.added;
  }

  const filename = options.filename ?? "resume.tex";
  return {
    patched,
    appliedCount: replacements.length,
    hyperrefAdded,
    diff: unifiedDiff(source, patched, filename),
  };
}

/** Produce a clean line-by-line unified diff (AC-1.3) using LCS on lines. */
export function unifiedDiff(original: string, patched: string, filename = "resume.tex"): string {
  if (original === patched) return "";
  const a = original.split("\n");
  const b = patched.split("\n");

  // Trim shared prefix/suffix to keep LCS table small and fast even for large resumes.
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const midA = a.slice(prefix, a.length - suffix);
  const midB = b.slice(prefix, b.length - suffix);
  const m = midA.length;
  const n = midB.length;

  const ops: { kind: " " | "-" | "+"; line: string }[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ kind: " ", line: a[i] ?? "" });

  // Build LCS table for the changed middle section.
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    const row = dp[i];
    const nextRow = dp[i + 1];
    if (!row || !nextRow) continue;
    for (let j = n - 1; j >= 0; j--) {
      row[j] =
        midA[i] === midB[j]
          ? (nextRow[j + 1] ?? 0) + 1
          : Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
    }
  }

  let i = 0;
  let j = 0;
  while (i < m || j < n) {
    if (i < m && j < n && midA[i] === midB[j]) {
      ops.push({ kind: " ", line: midA[i] ?? "" });
      i++;
      j++;
    } else if (i < m && (j === n || (dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0))) {
      ops.push({ kind: "-", line: midA[i] ?? "" });
      i++;
    } else {
      ops.push({ kind: "+", line: midB[j] ?? "" });
      j++;
    }
  }

  for (let k = a.length - suffix; k < a.length; k++) ops.push({ kind: " ", line: a[k] ?? "" });

  const CONTEXT = 2;
  const changed = ops.map((op) => op.kind !== " ");
  const hunks: string[] = [`--- a/${filename}`, `+++ b/${filename}`];

  let idx = 0;
  while (idx < ops.length) {
    if (!changed[idx]) {
      idx++;
      continue;
    }
    const start = Math.max(0, idx - CONTEXT);
    let end = idx;
    while (end < ops.length) {
      if (changed[end]) {
        end++;
        continue;
      }
      let nextChanged = end;
      while (
        nextChanged < ops.length &&
        !changed[nextChanged] &&
        nextChanged - end <= CONTEXT * 2
      ) {
        nextChanged++;
      }
      if (nextChanged < ops.length && changed[nextChanged]) {
        end = nextChanged;
      } else {
        end = Math.min(ops.length, end + CONTEXT);
        break;
      }
    }

    let oldStart = 1;
    let newStart = 1;
    for (let k = 0; k < start; k++) {
      const op = ops[k];
      if (op?.kind !== "+") oldStart++;
      if (op?.kind !== "-") newStart++;
    }
    let oldCount = 0;
    let newCount = 0;
    const hunkLines: string[] = [];
    for (let k = start; k < end; k++) {
      const op = ops[k];
      if (!op) continue;
      if (op.kind !== "+") oldCount++;
      if (op.kind !== "-") newCount++;
      hunkLines.push(`${op.kind}${op.line}`);
    }
    hunks.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`, ...hunkLines);
    idx = end;
  }

  return hunks.join("\n");
}
