# RepoWiki — working agreement

RepoWiki generates a feature-scoped, citation-backed wiki for a git repository.
Spec: `docs/superpowers/specs/2026-09-30-repowiki-v1-design.md`. Plans: `docs/superpowers/plans/`.
This repo is also RepoWiki's own test subject, so its history must read cleanly.

## Commands
- `pnpm install` — install dependencies (Node 24, pnpm 10)
- `pnpm check` — typecheck + lint + test; must pass before every commit
- `pnpm test` · `pnpm typecheck` · `pnpm lint` · `pnpm format`
- `pnpm manifest:build <repo> [rev] [--out dir]` — index, cluster, and build the manifest live (Haiku 5.5 via the Batches API); writes only under `~/.repowiki/<repo>/` or `--out`
- `pnpm wiki:build <repo> [rev] [--out dir] [--dry-run]` — write, verify and link every page from the stored manifest, then the project's About article (Haiku 5.5 via the Batches API), and write `export.json`; prints the cost estimate first; writes only under `~/.repowiki/<repo>/` or `--out`
- `pnpm wiki:check <repo> [--out dir]` — check the stored wiki and its About article: every citation resolves with a matching hash, no link points nowhere
- `pnpm wiki:update <repo> <rev> [--out dir] [--dry-run]` — move a stored wiki to a newer commit, rewriting only pages with stale claims, coverage gaps or changed files (live; prints its estimate first)
- `pnpm site:build --export <export.json> [--out dir] [--base path] [--repo-url url]` · `pnpm site:preview` · `pnpm site:demo` — build and serve the static reader; no API key
- `pnpm sandbox:capture --source <checkout> --out <wiki dir> (--export <export.json> | --eval-id <id>)` — boot a web repo in a hardened container (one at a time, Docker), capture a screenshot per documented feature into `<wiki dir>/screenshots/` and `screenshots.json`; a repo it cannot run is reported not-runnable
- `pnpm eval:quality` · `pnpm standin:wiki` — the wiki-quality harness (fixed repo set, rubric, judge only with `--judge`) and an LLM-free stand-in wiki builder for it
- `pnpm eval:run` · `pnpm eval:report` · `pnpm eval:accuracy` — the Q&A harness in `packages/eval`
- `pnpm cassettes:record <test files>` — re-record LLM cassettes live (needs `ANTHROPIC_API_KEY` in `.env`; costs money; review the diff)

## Layout
- `packages/core` — zod schemas and types shared by every package; no I/O besides hashing
- `packages/engine` — pipeline modules (`store/` first; later `index/`, `cluster/`, `manifest/`, `write/`, `verify/`, `link/`, `freshness/`). Modules import each other only through their own `index.ts`.
- `packages/query` — the wiki as text an agent reads (search, page rendering, tool helpers, as-of views); used by eval; depends on `core` and `zod` only: no engine, LLM, process or network
- `packages/hosted` — the hosted product's rules as pure functions (entities, state transitions, authorization, URL rules, plan limits, refusals; Contract spec `2026-10-14-repowiki-hosted-contract-design.md`); depends on `core` and `zod` only: no I/O, clock or randomness
- `packages/server` — the hosted web app, the worker's internal API and the LLM proxy (spec 2 `2026-10-14-repowiki-hosted-slice-design.md`): `node:http`, Postgres through `Db` (PGlite in tests and dev), every rule a call into `@repowiki/hosted`
- `packages/worker` — the program a hosted job runs (spec 2 S9): lease, bare clone, then the engine CLIs through the server's LLM proxy with only the job token; reports through the internal API; `fixture` mode for the demo; never imports `server`
- `packages/sandbox` — runs a repo in a hardened Docker container and captures feature screenshots with Playwright (ADR-0024); depends on `core` only; hosted use is held until a security review
- `packages/llm` — the `Provider` interface, the Claude implementation (structured output, prompt caching, Message Batches), the `TokenLedger`, and record/replay cassettes
- `packages/site` — the Astro static reader built from `export.json`
- `packages/eval` — the Q&A harness comparing an agent reading the wiki with one reading the repo
- The Ask sidebar and the MCP server are shelved on the `ask/restore` and `mcp/restore` branches (ADR-0009)
- `scripts/tracker` — seeds GitHub labels and issues from `seed.json`
- `docs/decisions` — ADRs

## Workflow
1. Every change starts from a GitHub issue. Features are `[Fnn]` issues; work happens in `[Mn]` task sub-issues, each sized to one PR.
2. Branch from an up-to-date `main`: `mN/short-description`.
3. TDD: failing test → minimal code → green → commit. Commit at every green step.
4. Commits follow Conventional Commits with a scope, e.g. `feat(core): add Citation schema`. Every commit passes `pnpm check`. No `Co-Authored-By` or AI attribution. Never `--no-verify`.
5. One PR closes exactly one ticket (`Closes #n`) and stays under ~300 changed lines, not counting lockfiles, fixtures, and cassettes.
6. Merge with a merge commit (`gh pr merge --merge --delete-branch --author-email sean.may101@gmail.com`) once CI is green. Merge commits are what replay reads, so they must carry the project email. Never squash or rebase-merge (ADR-0002).
7. Reshaping, deferring, or rejecting a feature requires an ADR in `docs/decisions/`.

## Code rules
- ESM, strict TypeScript, relative imports with the `.ts` extension, no `enum`/`namespace`. Node runs the sources directly via type stripping; there is no build step.
- Validate data at boundaries with the `@repowiki/core` schemas. The store parses on write and on read.
- Tests are co-located `*.test.ts` files. Tests never call the network or an LLM; LLM calls go through record/replay cassettes.
- RepoWiki never writes inside a repo it documents. Wiki data lives in `~/.repowiki/<repo>/` or the `--out` directory.
- Dependency versions are pinned exactly. Review each new dependency (maintenance, downloads, license) before adding it.
- Any change to a @repowiki/core schema that rejects previously stored bodies must ship with a store migration (packages/engine/src/store/migrations.ts) that rewrites them. Never edit a shipped migration; append one.
