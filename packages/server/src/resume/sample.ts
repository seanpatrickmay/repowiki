import type { ResumeCatalog } from "@repowiki/hosted";
import { PDFDocument, rgb, StandardFonts } from "pdf-lib";

/** Jordan Avery's sample RepoWiki catalog for the interactive landing/sandbox demo (Section 6). */
export function jordanSampleCatalog(publicOrigin: string): ResumeCatalog {
  const base = `${publicOrigin}/example`;
  return {
    handle: "jordan",
    displayName: "Jordan Avery",
    profileUrl: base,
    projects: [
      {
        slug: "alphasettler",
        title: "AlphaSettler",
        summary:
          "Catan game-playing AI in Rust and Python using AlphaZero-style search and neural rollouts.",
        url: `${base}/alphasettler/`,
        technologies: ["Rust", "Python", "PyTorch"],
        features: [
          {
            id: "mcts-search",
            title: "Parallel MCTS Search",
            summary:
              "Multi-threaded Monte Carlo Tree Search engine with virtual loss and batched leaf evaluation.",
            url: `${base}/alphasettler/wiki/mcts-search/`,
          },
          {
            id: "policy-network",
            title: "PyTorch Policy Network",
            summary: "Residual neural policy and value head trained via self-play replay buffers.",
            url: `${base}/alphasettler/wiki/policy-network/`,
          },
        ],
      },
      {
        slug: "lecteuraide",
        title: "LecteurAide",
        summary:
          "French reading companion with inline morphological lookup and spaced repetition scheduling.",
        url: `${base}/lecteuraide/`,
        technologies: ["TypeScript", "SQLite"],
        features: [
          {
            id: "spaced-repetition",
            title: "Spaced Repetition Scheduler",
            summary: "FSRS-inspired review queue tracking lemma retention and recall intervals.",
            url: `${base}/lecteuraide/wiki/spaced-repetition/`,
          },
        ],
      },
      {
        slug: "life-dashboard",
        title: "Life Dashboard",
        summary:
          "Personal planning hub combining calendar ingestion, habit tracking, and weekly focus summaries.",
        url: `${base}/life-dashboard/`,
        technologies: ["TypeScript", "Node.js", "PostgreSQL"],
        features: [
          {
            id: "calendar-sync",
            title: "Incremental Calendar Sync",
            summary:
              "Delta token polling worker reconciling iCal and Google Calendar events into Postgres.",
            url: `${base}/life-dashboard/wiki/calendar-sync/`,
          },
        ],
      },
    ],
  };
}

/** Realistic 1-page Jake's-Resume-style Overleaf LaTeX sample for Jordan Avery (US-1 + Hero Demo). */
export const JORDAN_SAMPLE_TEX = `\\documentclass[letterpaper,11pt]{article}
\\usepackage[margin=0.6in]{geometry}
\\usepackage{enumitem}
\\newcommand{\\resumeProjectHeading}[2]{\\item\\textbf{#1} \\hfill #2}
\\newcommand{\\resumeItem}[1]{\\item\\small{#1}}
\\begin{document}
\\begin{center}
  {\\LARGE \\textbf{Jordan Avery}} \\\\
  Boston, MA $|$ jordan.avery@university.edu $|$ \\href{https://github.com/jordan-avery}{github.com/jordan-avery}
\\end{center}

\\section*{Projects}
\\begin{itemize}[leftmargin=0.15in]
  \\resumeProjectHeading{\\textbf{AlphaSettler} $|$ \\emph{Rust, Python, PyTorch}}{2026}
  \\begin{itemize}
    \\resumeItem{Built parallel MCTS search engine in Rust with virtual loss achieving 1.8x rollout speedup.}
    \\resumeItem{Trained PyTorch policy network on 40k self-play Catan games with batched GPU inference.}
  \\end{itemize}

  \\resumeProjectHeading{\\textbf{LecteurAide} $|$ \\emph{TypeScript, SQLite}}{2025}
  \\begin{itemize}
    \\resumeItem{Designed spaced repetition scheduler tracking 1,200+ French lemmas with offline sync.}
  \\end{itemize}

  \\resumeProjectHeading{\\textbf{Life Dashboard} $|$ \\emph{TypeScript, Node.js, PostgreSQL}}{2025}
  \\begin{itemize}
    \\resumeItem{Implemented incremental calendar sync reconciling Google Calendar and iCal feeds.}
  \\end{itemize}
\\end{itemize}
\\end{document}
`;

let cachedSamplePdf: Uint8Array | null = null;

/** Generate a crisp 1-page vector PDF sample resume for Jordan Avery (cached in memory). */
export async function jordanSamplePdf(): Promise<Uint8Array> {
  if (cachedSamplePdf !== null) return new Uint8Array(cachedSamplePdf);
  const doc = await PDFDocument.create();
  doc.setTitle("Jordan Avery — Software Engineering Resume");
  doc.setAuthor("Jordan Avery");
  const page = doc.addPage([612, 792]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);

  const ink = rgb(0.1, 0.12, 0.15);
  const muted = rgb(0.35, 0.39, 0.43);
  const rule = rgb(0.75, 0.78, 0.82);

  page.drawText("Jordan Avery", { x: 54, y: 734, size: 20, font: bold, color: ink });
  page.drawText("Boston, MA  |  B.S. Computer Science (2027)  |  github.com/jordan-avery", {
    x: 54,
    y: 714,
    size: 9.5,
    font: regular,
    color: muted,
  });

  page.drawText("PROJECTS", { x: 54, y: 682, size: 11, font: bold, color: ink });
  page.drawLine({ start: { x: 54, y: 677 }, end: { x: 558, y: 677 }, thickness: 0.8, color: rule });

  // Project 1
  page.drawText("AlphaSettler", { x: 54, y: 656, size: 11, font: bold, color: ink });
  page.drawText("Rust, Python, PyTorch", { x: 132, y: 656, size: 10, font: italic, color: muted });
  page.drawText("2026", { x: 530, y: 656, size: 10, font: regular, color: muted });
  page.drawText(
    "- Built parallel MCTS search engine in Rust with virtual loss achieving 1.8x rollout speedup.",
    { x: 66, y: 638, size: 10, font: regular, color: ink },
  );
  page.drawText(
    "- Trained PyTorch policy network on 40k self-play Catan games with batched GPU inference.",
    { x: 66, y: 622, size: 10, font: regular, color: ink },
  );

  // Project 2
  page.drawText("LecteurAide", { x: 54, y: 594, size: 11, font: bold, color: ink });
  page.drawText("TypeScript, SQLite", { x: 130, y: 594, size: 10, font: italic, color: muted });
  page.drawText("2025", { x: 530, y: 594, size: 10, font: regular, color: muted });
  page.drawText(
    "- Designed spaced repetition scheduler tracking 1,200+ French lemmas with offline sync.",
    { x: 66, y: 576, size: 10, font: regular, color: ink },
  );

  // Project 3
  page.drawText("Life Dashboard", { x: 54, y: 548, size: 11, font: bold, color: ink });
  page.drawText("TypeScript, Node.js, PostgreSQL", {
    x: 146,
    y: 548,
    size: 10,
    font: italic,
    color: muted,
  });
  page.drawText("2025", { x: 530, y: 548, size: 10, font: regular, color: muted });
  page.drawText(
    "- Implemented incremental calendar sync reconciling Google Calendar and iCal feeds.",
    { x: 66, y: 530, size: 10, font: regular, color: ink },
  );

  cachedSamplePdf = await doc.save();
  return new Uint8Array(cachedSamplePdf);
}
