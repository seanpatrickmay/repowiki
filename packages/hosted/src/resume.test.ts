import { describe, expect, it } from "vitest";
import { authorize, type Caller } from "./policy.ts";
import {
  catalogTargets,
  dayOf,
  type ProposedLink,
  RESUME_LIMITS,
  type ResumeCatalog,
  type ResumeSpan,
  sanitizeLinkPlan,
  validateResumeUpload,
} from "./resume.ts";
import { anAccount } from "./test-fixtures.ts";

const NOW = "2026-10-14T12:00:00Z";
const free: Caller = { kind: "account", account: anAccount({ plan: "free" }) };
const pro: Caller = { kind: "account", account: anAccount({ plan: "pro" }) };

const CATALOG: ResumeCatalog = {
  handle: "jordan",
  displayName: "Jordan Avery",
  profileUrl: "https://repowiki.app/jordan",
  projects: [
    {
      slug: "alphasettler",
      title: "AlphaSettler",
      summary: "Catan AI engine in Rust and Python.",
      url: "https://repowiki.app/jordan/alphasettler/",
      technologies: ["Rust", "Python"],
      features: [
        {
          id: "mcts-search",
          title: "Parallel MCTS Search",
          summary: "Tree search with batched neural rollouts.",
          url: "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
        },
      ],
    },
  ],
};

const SPANS: ResumeSpan[] = [
  {
    id: "s1",
    kind: "tex",
    line: 12,
    startOffset: 10,
    endOffset: 76,
    text: "AlphaSettler — Built parallel MCTS engine achieving 1.8x speedup.",
  },
];

describe("validateResumeUpload (AC-4.1)", () => {
  it("accepts valid PDF up to 2 MB and LaTeX up to 200 KB", () => {
    expect(
      validateResumeUpload({
        format: "pdf",
        filename: "resume.pdf",
        byteLength: RESUME_LIMITS.pdfMaxBytes,
      }).ok,
    ).toBe(true);
    expect(
      validateResumeUpload({
        format: "tex",
        filename: "resume.tex",
        byteLength: RESUME_LIMITS.texMaxBytes,
      }).ok,
    ).toBe(true);
  });

  it("refuses oversized PDF or LaTeX uploads and unknown formats", () => {
    expect(
      validateResumeUpload({
        format: "pdf",
        filename: "huge.pdf",
        byteLength: RESUME_LIMITS.pdfMaxBytes + 1,
      }),
    ).toMatchObject({ ok: false, code: "invalid-input" });
    expect(
      validateResumeUpload({
        format: "tex",
        filename: "huge.tex",
        byteLength: RESUME_LIMITS.texMaxBytes + 1,
      }),
    ).toMatchObject({ ok: false, code: "invalid-input" });
    expect(
      validateResumeUpload({
        format: "docx",
        filename: "resume.docx",
        byteLength: 1024,
      }),
    ).toMatchObject({ ok: false, code: "invalid-input" });
  });
});

describe("sanitizeLinkPlan guardrails (AC-3.1..AC-3.3)", () => {
  const link = (patch: Partial<ProposedLink>): ProposedLink => ({
    id: "l1",
    spanId: "s1",
    matchedText: "AlphaSettler",
    targetUrl: "https://repowiki.app/jordan/alphasettler/",
    targetKind: "project",
    targetTitle: "AlphaSettler",
    targetSummary: "Catan AI engine in Rust and Python.",
    confidence: "high",
    reason: "Exact project match",
    enabled: true,
    ...patch,
  });

  it("keeps verbatim catalog links and drops hallucinated URLs or rewritten text", () => {
    const plan = sanitizeLinkPlan({
      format: "tex",
      spans: SPANS,
      catalog: CATALOG,
      needsHyperref: true,
      links: [
        link({ id: "l1", matchedText: "AlphaSettler" }),
        link({
          id: "l2",
          matchedText: "parallel MCTS engine",
          targetUrl: "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
          targetKind: "feature",
          confidence: "high",
        }),
        link({
          id: "l3",
          matchedText: "AlphaSettler",
          targetUrl: "https://evil.example.com/phish",
        }),
        link({
          id: "l4",
          matchedText: "Rewritten MCTS text not in resume",
          targetUrl: "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
        }),
      ],
    });
    expect(plan.needsHyperref).toBe(true);
    expect(plan.links.map((l) => l.id)).toEqual(["l1", "l2"]);
    expect(plan.links[1]?.targetTitle).toBe("AlphaSettler · Parallel MCTS Search");
  });

  it("drops overlapping links on the same span, keeping higher confidence", () => {
    const plan = sanitizeLinkPlan({
      format: "tex",
      spans: SPANS,
      catalog: CATALOG,
      links: [
        link({ id: "low", matchedText: "parallel MCTS", confidence: "medium" }),
        link({
          id: "high",
          matchedText: "parallel MCTS engine",
          targetUrl: "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
          confidence: "high",
        }),
      ],
    });
    expect(plan.links.map((l) => l.id)).toEqual(["high"]);
  });

  it("indexes profile, project, and feature URLs in catalogTargets", () => {
    const targets = catalogTargets(CATALOG);
    expect([...targets.keys()]).toEqual([
      "https://repowiki.app/jordan",
      "https://repowiki.app/jordan/alphasettler/",
      "https://repowiki.app/jordan/alphasettler/wiki/mcts-search/",
    ]);
  });

  it("computes UTC date buckets via dayOf", () => {
    expect(dayOf("2026-10-14T23:30:00-05:00")).toBe("2026-10-15");
    expect(dayOf("2026-10-14T12:00:00Z")).toBe("2026-10-14");
  });
});

describe("resume authorization (AC-4.1, AC-4.2)", () => {
  it("allows Free up to 3 resume previews/day and unlimited on Pro", () => {
    expect(authorize("resume.match", { now: NOW, caller: free, resumeMatchesToday: 0 }).ok).toBe(
      true,
    );
    expect(authorize("resume.match", { now: NOW, caller: free, resumeMatchesToday: 2 }).ok).toBe(
      true,
    );
    expect(
      authorize("resume.match", { now: NOW, caller: free, resumeMatchesToday: 3 }),
    ).toMatchObject({ ok: false, code: "plan-resume-limit" });
    expect(authorize("resume.match", { now: NOW, caller: pro, resumeMatchesToday: 99 }).ok).toBe(
      true,
    );
  });

  it("gates resume.export strictly behind Pro", () => {
    expect(authorize("resume.export", { now: NOW, caller: free })).toMatchObject({
      ok: false,
      code: "pro-required",
    });
    expect(authorize("resume.export", { now: NOW, caller: pro })).toEqual({
      ok: true,
      value: true,
    });
    expect(authorize("resume.export", { now: NOW, caller: { kind: "anonymous" } })).toMatchObject({
      ok: false,
      code: "not-signed-in",
    });
  });
});
