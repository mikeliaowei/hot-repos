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

OWN-WORLD: Ink ground #0B0D10, slate panels #1C2127, steel #6B7178 secondary, panel-light text #E6E8EB, one alert yellow #FFD400 reserved for change (rank moves, new entries, warnings) and the focused control. Condensed signage face (Barlow Semi Condensed) for wordmark, column labels and figures; mono (JetBrains Mono) for uppercase labels and data; system sans for descriptions. Hairline rules, no cards, no shadows.

STORY: The visitor sees at once which repos are taking off and which just moved, opens one to read its pass (gained, previous window, acceleration, total, created, exact or estimated, 14-day bars), filters or searches, and leaves for GitHub.

FIRST VIEWPORT: Top bar with HOT REPOS wordmark, Trending/Breakouts/Search tabs and the board clock (updated time, next update). A filter bar (24h/7d, language, topic, lists & forks). Then the board: # | Repository + one-line description | Language | Gained | Total | Status, eight-plus rows visible on desktop.

FORM: Gate Board (catalog challenger vernacular-ephemera-boarding-pass-and-gate-board), chosen over the assigned Heat Stripes; seed:223cb4ce9f85422a. Signature interaction: status chips for rows that moved flip in like a board update; opening a row unfolds a segmented boarding-pass detail with perforated dividers.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
