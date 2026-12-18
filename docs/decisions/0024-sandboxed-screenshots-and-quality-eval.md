# 0024. Sandboxed runs, feature screenshots and a wiki-quality eval

- Status: accepted (hosted use held)
- Date: 2026-12-17
- Amends: the export contract (`WikiExport` gains `screenshots`)

## Context

A wiki for a web app reads better with the running app in it, and nothing measured whether a
generator change made a wiki better. Running a stranger's code is the risk: it must not reach host
secrets, the cloud metadata address or the network, and it must stop on time. The decision to hold
launch until quality improves (`repowiki-quality-before-publish`) needs a measure to improve.

## Decision

- **A sandbox runner (`packages/sandbox`).** Ruling: one Docker container at a time, run with
  `--read-only`, `--cap-drop ALL`, `no-new-privileges`, `--pids-limit`, memory/CPU/`nofile` limits,
  a non-root user and explicit environment variables only (never the host's). Install and boot run
  on separate `--internal` networks; install reaches package registries only through an allowlist
  proxy (CONNECT 443, public-address check against DNS rebinding); the running app has no route
  out. Install, boot and lifetime have timeouts and the container is killed at each.
  — Isolation is enforced by tests (host env, egress and metadata address, timeout kill, pids
  limit), not by convention. — Cost if wrong: a tightened flag.
- **No bind mounts.** Ruling: the source reaches the container as a tar on stdin into a tmpfs
  volume kept alive by a holder container. — Colima's VM does not see new host directories, and a
  bind mount would also hand the container the host path. — Cost if wrong: one function.
- **The browser stays on the host for now.** Ruling: Playwright (headless Chromium) drives the
  published loopback port; a request context allows same-origin only, replacing foreign images
  with a placeholder and aborting other foreign requests; since that filter does not see
  WebSockets or WebRTC, Chromium also sends every connection but the app's `host:port` to a dead
  proxy and keeps WebRTC off UDP. — Smallest slice that works on one
  machine. — Cost if wrong: production needs the browser in a container (a recommendation).
- **Screenshots follow the generator's features.** Ruling: a deterministic matcher scores each
  discovered page against each feature (route, title, headings) and keeps the best, with
  captions of plain text. A repo that cannot be run is `not-runnable` with a reason and its wiki
  carries no images. — The same feature list the wiki documents, so a figure sits in its section.
- **`WikiExport.screenshots` is nullable and defaults to null.** Ruling: no store migration, as
  old bodies still parse. Images live in `screenshots/` beside `export.json`, behind an
  ObjectStore-shaped `ScreenshotSink`; the reader drops entries whose file is missing.
- **Hosted screenshots stay off.** Ruling: the hosted export keeps `screenshots: null` until the
  sandbox security review passes, and no private repository is run.
- **A wiki-quality eval (`packages/eval/src/quality`).** Ruling: six pinned repos, a rubric
  (accuracy .35, coverage .25, clarity .20, visual .20) and a judge that must be a different model
  from the generator (`assertIndependent`). Runs compare as before/after; a drop over 2 points is
  a regression. `pnpm standin:wiki` builds an LLM-free extractive wiki so the harness and the
  screenshots can be measured without a key.

## Consequences

- The first measured gain is Visual (+53 mean over the three web repos, +10.67 overall) from the
  stand-in wiki. Accuracy, coverage and clarity from it are not evidence about the Haiku generator,
  and coverage is circular. The live baseline and the LLM judge need `ANTHROPIC_API_KEY`.
- The eval set's ground-truth feature lists and run hints were not verified against the pinned
  commits, and `mobx` is not cloned.
