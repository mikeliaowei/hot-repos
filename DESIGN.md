# Design: Hot Repos public site

World: **Gate Board**. The ranking reads like an airport departure board: fixed columns, tabular figures, and one alert colour that only marks change. Source of truth for the code is `site/app.css` and `site/app.js`; product truth is in PRODUCT.md.

## Colour (Restrained: neutrals plus one alert)

| Token | Value | Job |
|---|---|---|
| `--ink` | `#0b0d10` | page ground |
| `--slate` | `#161a1f` | top bar, open row, inputs |
| `--slate-2` | `#1f252c` | hover, current tab |
| `--rule` | `#2a3038` | every hairline |
| `--steel` | `#6b7178` | non-text marks only |
| `--dim` | `#9aa1aa` | secondary text (about 7:1 on ink) |
| `--text` | `#e6e8eb` | primary text |
| `--alert` | `#ffd400` | change only: lit status chips (new entry, up 3+ places), warnings, focus ring, selection |

Dark only (`color-scheme: dark`): the board is a lit sign in a dark hall, and developers read it at their desks, often late. Yellow never decorates; if nothing moved, no yellow shows.

## Type

- **Signage**: Barlow Semi Condensed 500/600/700, self-hosted in `site/fonts/`. Used for the wordmark, repo names, ranks, every figure, and the detail values.
- **Labels and data**: JetBrains Mono, uppercase, letter-spacing 0.08em. Used for column heads, tabs, status chips, tags, the clock and the status line.
- **Prose**: the system sans, for descriptions and help text.
- All numbers use `font-variant-numeric: tabular-nums`.

## Components

- **Board**: a semantic `<table>` with sticky column heads. Columns are # | Repository (owner dimmed, name bold, one-line description) | Language | Gained (+ `EST`/`SNAP` tag) | Total | Status. Rows are hairline-ruled, with no cards and no shadows.
- **Status chip**: `Steady` (quiet), `Up n` / `Down n` with a drawn triangle, and lit yellow `New`, or `Up n` when n is at least 3 places and 20% of the old position. On Breakouts it shows the age; on Search, the match score.
- **Pass** (the opened row): a full description, then a 3×2 grid of labelled cells divided by dashed hairlines (Gained, Previous window, Speed-up, Total stars, Created, Language), the Open on GitHub outline button, the score breakdown, a 14-day bar chart with the peak bar lit white, and topic buttons that filter Trending.
- **Controls**: a segmented 24 hours / 7 days toggle (the pressed segment is inverted), selects and inputs on slate with a yellow focus border, and the native checkbox with `accent-color`.
- **States**: loading (a yellow scan bar), empty and error messages in large signage type with one line of help, and a warning panel with a yellow icon block.

## Motion

One moment only: on the first load, the lit status chips flip over once, like board flaps, staggered 35 ms per row. Under reduced motion nothing animates.

## Layout

The content is at most 1320 px wide, with gutters of `clamp(16px, 4vw, 48px)`. Below 760 px of container width, rows become two-line entries (rank | name + description | gained, then language | status) and the Total column is dropped. The pass becomes a 2-column grid with the chart below it.
