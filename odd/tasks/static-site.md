# static-site

Objective: free public hot-repos website at hotrepos.deepairesearch.dev. Branch: main (personal project, direct
pushes). Delivery: single slices pushed to main. Test runner: `.venv/bin/python -m unittest`.

## Specs

- S1. "yes, build the GitHub Actions + Cloudflare Pages version": a scheduled GitHub Actions workflow runs the
  existing `hotrepos update` hourly and publishes a static site on Cloudflare at the user's domain
  (`deepairesearch.dev`), public, $0.
- S2. The site shows Trending (1d/7d, language, topic, lists toggle), Breakouts and semantic Search, with the same
  numbers the CLI/MCP compute (export reuses `score.compute`/`score.breakouts`).
- S3. Search runs in the visitor's browser with the same model as `hotrepos search` (potion-base-8M), checked
  against Python for token ids and vectors.
- S4. The database persists between workflow runs; the GitHub token stays a GitHub secret, never in the site.
- S5. README explains the one-time setup (Cloudflare API token, secrets, first run).

Assumptions: hosting as a Workers static-assets site instead of Pages (no documented monthly deploy cap; static
requests free); DB kept as a release asset (`data` release) of this public repo.

## Tasks

| ID | Specs | Route | Status | Commit |
|---|---|---|---|---|
| T1 | S2, S3 | inline | done | f29d3dc |
| T2 | S2, S3 | inline | done | f29d3dc |
| T3 | S1, S4, S5 | inline | done, deploy pending user setup | (this commit) |

T1: `hotrepos export <dir>` writes data.json + model files. T2: static site (index.html, app.js, search.js).
T3: workflow, wrangler config, README.

## Log

- L1 (2026-12-17): "yes, build the GitHub Actions + Cloudflare Pages version"
- L2: Route: inline for all tasks (no parallel units or context reason for writers). Engram mirror pending
  (tools not loaded in this session).
- L3: T1 RED (no export module) -> GREEN, 7 tests. T2: search.js parity test vs model2vec passes for 9 samples
  (accents, CJK, emoji, over-long word); breaking lowercase makes it fail. Real-Chrome screenshots of trending,
  search, breakouts at 390px, and an opened detail: no JS errors, no horizontal scroll; site search top 5 equals
  `hotrepos search`. Fixed: search results below the top-500 cut had no star numbers (more_stats); chart labels.
- L4: T3 wrangler dry run passes (assets read from site/). Not yet run on GitHub/Cloudflare: needs the user's
  CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID secrets. Next: user setup, then first workflow run.
