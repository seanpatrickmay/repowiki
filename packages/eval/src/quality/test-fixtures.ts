import {
  type Revision,
  SCHEMA_VERSION,
  type Screenshot,
  type WikiExport,
  type WikiScreenshots,
} from "@repowiki/core";
import {
  bodyClaim,
  INGEST_PY,
  leadClaim,
  makeFeature,
  makeManifest,
  makeRevision,
  SHA_A,
} from "@repowiki/core/test-fixtures";
import type { QualityRepo } from "./eval-set.ts";

export const SOURCES: ReadonlyMap<string, string> = new Map([["src/signals/ingest.py", INGEST_PY]]);

export const WEB_ENTRY: QualityRepo = {
  id: "demo",
  repo: "acme/demo",
  sha: SHA_A,
  kind: "web-app",
  description: "A demo web app that ingests signals.",
  run: { stack: "flask", install: [], start: "flask run", port: 5000, healthPath: "/" },
  groundTruthSource: "readme-author-written",
  groundTruth: [
    { id: "ingest", title: "Ingestion", keywords: ["ingest", "chunk", "signal"] },
    { id: "deliver", title: "Deliverables", keywords: ["deliverable", "crud", "records"] },
    { id: "search", title: "Search", keywords: ["search", "index", "query"] },
    { id: "login", title: "Login", keywords: ["login", "password", "session"] },
  ],
};

const { run: _run, ...withoutRun } = WEB_ENTRY;
export const LIB_ENTRY: QualityRepo = {
  ...withoutRun,
  id: "lib",
  repo: "acme/lib",
  kind: "library",
};

/** One page: a short lead, then one cited body claim per text (default: a resolving citation). */
export function page(
  featureId: string,
  texts: string[],
  overrides: Partial<Revision> = {},
): Revision {
  return makeRevision({
    id: `rev-${featureId}`,
    featureId,
    seeAlso: [],
    sections: [
      {
        key: "lead",
        claims: [leadClaim({ id: "lead-1", supports: ["c-1"], text: `${featureId} in brief.` })],
      },
      { key: "overview", claims: texts.map((text, i) => bodyClaim({ id: `c-${i + 1}`, text })) },
    ],
    ...overrides,
  });
}

export function wikiOf(pages: Revision[], screenshots: WikiScreenshots | null = null): WikiExport {
  return {
    schemaVersion: SCHEMA_VERSION,
    repo: "demo",
    head: SHA_A,
    exportedAt: "2026-10-01T12:00:00Z",
    manifest: makeManifest({
      features: pages.map((p) => makeFeature({ id: p.featureId, title: p.featureId, aliases: [] })),
      membership: {},
    }),
    pages,
    history: Object.fromEntries(pages.map((p) => [p.featureId, [p]])),
    wikipedia: {},
    architecture: [],
    runs: [],
    inflight: null,
    people: null,
    screenshots,
  };
}

export function shot(featureId: string, caption = "The signals list"): Screenshot {
  return {
    file: `screenshots/${featureId}/home.png`,
    caption,
    route: "/",
    width: 1280,
    height: 800,
    sha256: "0".repeat(64),
    capturedAt: "2026-10-01T12:00:00Z",
  };
}

export const capturedWith = (...ids: string[]): WikiScreenshots => ({
  report: {
    status: "captured",
    reason: "captured the app",
    stack: "flask",
    at: "2026-10-01T12:00:00Z",
  },
  byFeature: Object.fromEntries(ids.map((id) => [id, [shot(id)]])),
});
