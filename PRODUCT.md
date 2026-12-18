# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Developers in general who want to spot rising GitHub repos early — a sharper GitHub Trending. They come to dig and research: filter by language and topic, search by meaning, and compare star curves before deciding what to try.

## Product Purpose

Hot Repos ranks the GitHub repositories gaining stars fastest right now, updated every hour. Success is a visitor finding a promising repo before it is widely known, and understanding why it ranks where it does.

## Positioning

Rankings come from measured star velocity (GH Archive star events plus exact stargazer timestamps from the GitHub API), not GitHub's opaque Trending page. It shows acceleration against the previous window, flags lists and forks, surfaces young "breakout" repos, and offers semantic search over every tracked repo, run in the browser.

## Operating Context

- Public static site at hotrepos.deepairesearch.dev, rebuilt hourly by GitHub Actions and served by Cloudflare Workers static assets. No server; everything runs client-side from `data.json` and a ~7 MB search model loaded on first search.
- Views: Trending (24 hours / 7 days, language filter, topic tag filter, include lists & forks), Breakouts (repos 2 to 8 weeks old, ranked by how much they sped up since last week), Search (by meaning). Expandable rows show a 14-day per-day star chart, facts, topics and a GitHub link. URL query params hold view state.
- Companion CLI, MCP server and local Streamlit UI exist in the same repo; this site is the public face.

## Capabilities and Constraints

- Numbers are either exact (from stargazer timestamps) or "estimated" (scaled from the GH Archive sample); the distinction must stay visible.
- Data can be stale or have gaps; the site warns when the newest hour is old.
- Search quality depends on the repo descriptions and topics; it is English-centric.
- Hosting is static files only; any design must work without a backend.

## Brand Commitments

- The name stays **Hot Repos** (confirmed by the user).
- Voice and feel: calm, professional, Linear/Vercel-like; no hype (confirmed by the user, 2026-12-17). Copy states what the data shows and how it was measured; no superlatives, exclamation marks or growth-hacking language.
- The user asked for the site to feel "more professional" (2026-12-17) and chose a polished product look over a themed costume: no shouty all-caps labels, and both a light and a dark theme.

## Evidence on Hand

Live data only: repo names, descriptions, languages, topics, star counts and per-day stars from `data.json`. No testimonials, user counts, press or logos exist; do not invent any.

## Product Principles

1. Data first: the ranking and the numbers behind it are the product.
2. Honest numbers: always show whether a figure is exact or estimated, and how fresh the data is.
3. Built for digging: filtering, search and comparing curves must be fast and keyboard-friendly.
4. Static and light: loads fast on any device with no server.
