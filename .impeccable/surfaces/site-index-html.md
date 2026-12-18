---
version: 1
slug: "site-index-html"
primary_target: "site/index.html"
related_targets: ["site/app.css","site/app.js"]
---

# Surface: Hot Repos public site (site/index.html)

Mode: Operate. Audience: developers spotting rising repos early; job: dig and research (filter, search by meaning, compare star curves). Constraints: static files only, data.json + in-browser search model; name stays "Hot Repos".

## Direction contract

THESIS: The ranking is a live departure board. Columns never move, every figure is tabular, and a repo that changed position since last hour's board stays lit in the alert yellow. Refuses the category default of stacked repo cards with a star count on the right.

OWN-WORLD: Neutral ink/white grounds in dark and light themes with hairline rules; one alert yellow #FFD400 reserved for change (rank moves, new entries) and selection. One family, Geist, sentence case, tabular figures; no tracked uppercase labels, no signage or mono costume (user, 2026-12-17: "make this site more professional feeling", toning down the costume). No cards, no shadows.

STORY: The visitor sees at once which repos are taking off and which just moved, opens one to read its pass (gained, previous window, acceleration, total, created, exact or estimated, 14-day bars), filters or searches, and leaves for GitHub.

FIRST VIEWPORT: Top bar with HOT REPOS wordmark, Trending/Breakouts/Search tabs and the board clock (updated time, next update). A filter bar (24h/7d, language, topic, lists & forks). Then the board: # | Repository + one-line description | Language | Gained | Total | Status, eight-plus rows visible on desktop.

FORM: Gate Board (catalog challenger vernacular-ephemera-boarding-pass-and-gate-board), chosen over the assigned Heat Stripes; seed:223cb4ce9f85422a. Signature interaction: lit status chips for rows that moved fade up once on load; opening a row unfolds a labelled detail grid with the 14-day chart.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
