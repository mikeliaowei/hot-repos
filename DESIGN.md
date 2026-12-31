# Design: Hot Repos public site

World: **Gate Board, quiet**. The ranking keeps a departure board's logic (fixed columns, tabular figures, one alert colour that only marks change) in the voice of a polished product UI: one sans, sentence case, light and dark themes. Source of truth for the code is `site/app.css` and `site/app.js`; product truth is in PRODUCT.md.

## Colour (Restrained: neutrals plus one alert)

Dark by default, and light when the system asks for it; the header toggle overrides either way and is remembered in `localStorage`. Tokens (dark / light):

| Token | Dark | Light | Job |
|---|---|---|---|
| `--page` | `#0b0d10` | `#ffffff` | page ground, header |
| `--raised` | `#12161b` | `#f7f8fa` | open row, warning |
| `--hover` | `#161b21` | `#f5f6f8` | hover, current tab, pressed segment |
| `--rule` / `--rule-strong` | `#23292f` / `#343b44` | `#e6e8ec` / `#d3d7dd` | hairlines, control borders |
| `--muted` | `#8f97a1` | `#5d6570` | secondary text |
| `--faint` | `#7c848e` | `#646c76` | ranks, placeholders, tags (at least 4.5:1 on every surface) |
| `--text` | `#e8eaed` | `#111418` | primary text |
| `--alert` | `#ffd400` | `#ffd400` | change only: lit rank marks (new entry, big jump), the legend key, the logo's lit cell, selection |
| `--alert-text` | `#ffd400` | `#7a5f00` | yellow used as text or an icon (warnings) |

Yellow never decorates: if nothing moved, no yellow shows. Focus rings use the text colour in light mode and yellow in dark mode.

## Type

One family: **Geist** (variable, 400 to 700), self-hosted in `site/fonts/`. Everything is sentence case, with no tracked uppercase labels. All numbers use `font-variant-numeric: tabular-nums`. The scale is compact and fixed: page title 24 px/600; repo names 14.5 px/600 with the owner at 400 muted; body and cells 13.5 to 14 px; column heads and meta 12.5 to 13 px/500 muted.

## Components

- **Intro**: a page title and one line of explanation per tab (Trending, Breakouts, Search).
- **Board**: a semantic `<table>` with sticky column heads. Columns are # | Repository (owner muted, name bold, one-line description) | Language | Gained | Total. Rows are hairline-ruled, with no cards and no shadows.
- **Status line**: the window, what the list is ranked by ("Ranked by heat: stars gained, speed-up and newness"), the usual count source ("Counts are estimated from GH Archive's sample unless tagged"), and on Trending what the arrows mean.
- **Gained cell**: the number, an `est`/`snap`/`exact` tag only when the row's source differs from the usual one, and one muted reason line: `×4.2 vs last week`, `From 0 last week`, `3 days old`, `Slowing down`, `Steady pace`. On Search it is the match (`Strong match`, `Good match`, `Loose match`, score in the tooltip) and `Not trending` when the repo gained nothing.
- **Rank movement**: under the rank, `▲n` / `▼n` with a drawn triangle and nothing for a steady row; lit yellow for `New`, or `▲n` when n is at least 3 places and 20% of the old position. Trending only.
- **Sorting**: total stars is the default order. The Gained and Total headers are buttons that sort by that number, largest first, and clicking the active one switches to the list's own ranking (heat, or speed-up on Breakouts); the active header shows `↓` and `aria-sort`. A matching Sort select in the controls works where the header is hidden (mobile); sorted by total, mobile rows show `517k stars` under the gain. Re-sorting hides the rank arrows, since they follow the heat ranking. Kept in the URL as `?sort=gained|heat` (total is the default and leaves no parameter). Search keeps its own order, closest match first by default; sorted by stars it keeps only Strong and Good matches (similarity ≥ 0.3), so a big repo that barely matches can't bury the relevant ones.
- **Heat sentence** (Trending detail): "Its heat comes from stars gained (67%) and speed-up (33%)."; replaces the raw score formula.
- **Detail** (the opened row): a full description, then a 3×2 grid of labelled cells divided by hairlines (Gained, Previous window, Speed-up, Total stars, Created, Language), the Open on GitHub outline button, the score breakdown, a 14-day bar chart with the peak bar lit white, and pill-shaped topic buttons that filter Trending.
- **Controls**: a segmented 24 hours / 7 days toggle (the pressed segment is raised), 34 px selects and inputs with 8 px radius, the native checkbox, and a theme toggle in the header.
- **States**: loading (a thin scan bar), empty and error messages as a short title plus one line of help, and a warning panel with a yellow icon.

## Motion

One moment only: on the first load, the lit rank marks fade up 3 px, staggered 25 ms per row. Under reduced motion nothing animates.

## Layout

The content is at most 1280 px wide, with gutters of `clamp(16px, 4vw, 40px)`. Below 760 px of container width, rows become two-line entries (rank | name + description | gained, then language | status) and the Total column is dropped. The detail becomes a 2-column grid with the chart below it.
