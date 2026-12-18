# hot-repos

Find the GitHub repos gaining stars fastest right now, from the command line or from any agent over MCP.

GitHub has no trending API, so hot-repos measures star velocity itself:

1. **Discover** candidates from [GH Archive](https://www.gharchive.org/) (hourly public events) and GitHub search (new repos).
2. **Measure** them with the GitHub API: exact recent stars from stargazer timestamps, plus star-count snapshots.
3. **Score** by stars gained, adjusted for repo size, acceleration against the previous window, and newness.

GH Archive now records only a small sample of GitHub (an hour was ~137 MB in late 2024, ~5 MB in late 2026,
and some hours are missing), so its counts only pick candidates. Every number says where it came from:

| `source` | Meaning |
|---|---|
| `measured` | Exact, from stargazer timestamps (needs a token: `gh auth login` or `GITHUB_TOKEN`) |
| `snapshot` | The difference between two star counts taken over time |
| `estimated` | GH Archive count scaled by the sample rate, learned from measured repos or, without a token, from repos created inside the loaded hours (all their stars fall in the sample window). In November 2026 the rate was about 1 in 69. |
| `sampled` | Raw GH Archive count; nothing measured yet to scale it |

**Which hours a window counts.** "Last 24 hours" and "last 7 days" end at the newest loaded GH Archive hour, not
at the clock: when `hotrepos update` has not run for days, the numbers cover a full window of the data you have
instead of a few hours of it (`hotrepos schedule on` keeps it current). `top`, `breakouts` and the UI say which hours they count ("Last 7 days up to
2026-11-13 02:00 UTC"), and warn when the data ends more than 6 hours ago or under 80% of the window's hours
are loaded. In `--json` and over MCP each row has `window_end` (UTC hour, exclusive) and `window_hours_loaded`.

## Setup

```bash
python3 -m venv .venv && .venv/bin/pip install -e .
gh auth login                        # optional but recommended; see "GitHub token" below
.venv/bin/hotrepos update            # GH Archive (7 days) + search + measure 150 candidates
```

## GitHub token

hot-repos works without a token, but every number is then an estimate. GitHub only lists who starred a repo,
with the time of each star, to signed-in requests (anonymous requests get `401`), and anonymous requests are
limited to 60 an hour. With a token, one `update` gives exact 1-day and 7-day numbers (`source: measured`) and
the limit is 5,000 requests an hour.

**Easiest: sign in to the GitHub CLI.** With [`gh`](https://cli.github.com) installed, run `gh auth login`
once. hot-repos asks `gh auth token` for the login's token whenever `GITHUB_TOKEN` and `GH_TOKEN` are not set.
gh keeps it in the OS keychain, so it works however hot-repos is started (an old terminal, an editor, a scheduled
job) and nothing goes into a plain-text file. If GitHub rejects it, run `gh auth login` again.

**Or create a token (free, no permissions needed).** hot-repos only reads public data. `GITHUB_TOKEN` (then
`GH_TOKEN`) wins over the gh login when set.

1. Open https://github.com/settings/personal-access-tokens/new.
2. Name it `hot-repos` and pick an expiry.
3. Under **Repository access** choose **Public repositories**, and leave every permission at "No access".
4. Generate it and copy the token. A classic token with no scopes ticked works too.

**Set it once, not every time.** `export` only lasts for the terminal you type it in. Add it to your shell
startup file so every new terminal has it:

```bash
echo 'export GITHUB_TOKEN=github_pat_...' >> ~/.zshrc   # your real token
source ~/.zshrc
echo ${#GITHUB_TOKEN}                                    # prints the length (not the token); 0 means not set
```

`~/.zshrc` is plain text: never commit or share it, and revoke the token on GitHub if it leaks.

**When to renew.** Only when the token expires (fine-grained tokens last up to a year; GitHub emails you
before). An expired token shows `GitHub rejected GITHUB_TOKEN`. Create a new one and replace the line in
`~/.zshrc`.

**Programs read `GITHUB_TOKEN` when they start.** A UI started from a terminal opened before you added the token
to `~/.zshrc` keeps showing "GitHub token: not set" (unless gh is signed in). Stop it (Ctrl+C) and run
`hotrepos ui` again from a new terminal, or use the gh login above.
The MCP server only reads the local database, so it doesn't need the token.

## Scheduled updates

Let hot-repos update itself instead of running `update` by hand (for the website, see "Website"). On macOS:

```bash
.venv/bin/hotrepos schedule on             # update now, then every hour (--every 6 for every 6 hours)
.venv/bin/hotrepos schedule status         # on or off, and how often
.venv/bin/hotrepos schedule off
```

`schedule on` installs a launchd job (`~/Library/LaunchAgents/io.github.hotrepos.update.plist`) that runs
`hotrepos update` on the same database, writes to `~/.local/share/hotrepos/update.log`, survives restarts and
catches up after the Mac wakes from sleep. Run it again to change the interval. The job does not read
`~/.zshrc`, so it gets its token from the gh login (`gh auth login`), not from `GITHUB_TOKEN`; the token is never
written into the job file.

On Linux, run `update` from cron. Cron doesn't read `~/.zshrc` either, so load it explicitly:

```cron
15 * * * * zsh -c 'source ~/.zshrc; cd ~/Dev/hot-repos && .venv/bin/hotrepos update' >> ~/.local/share/hotrepos/update.log 2>&1
```

## Commands

```bash
hotrepos top [--window 1d|7d] [--language Rust] [--topic agents] [--limit 20] [--include-lists] [--measured-only] [--json]
hotrepos breakouts [--limit 10] [--json]   # repos 2 to 8 weeks old that sped up most since last week
hotrepos search "what it does" [--window 1d|7d] [--limit 20] [--include-lists] [--json]   # find repos by meaning
hotrepos update | collect | discover | measure
hotrepos schedule on|off|status [--every 1]  # run update in the background (macOS)
hotrepos status                            # what's stored, token present
hotrepos export site [--previous old.json] # website data: site/data.json + search model (see "Website")
hotrepos ui [--host 127.0.0.1] [--port 8501]  # Streamlit UI
hotrepos serve                             # MCP server on stdio
```

`top` and `search` hide awesome-lists, tutorials, interview prep, forks and archived repos unless `--include-lists` is set.
Data lives in `~/.local/share/hotrepos/hotrepos.db`, or `$HOTREPOS_DB`, or `--db`.

## Semantic search

Find repos by what they do, in your own words, even when their description uses different ones:

```bash
.venv/bin/pip install -e ".[search]"
.venv/bin/hotrepos search "debloat my smart TV"
```

```
Repos matching "debloat my smart TV"
Stars: Last 7 days up to 2026-12-10 01:00 UTC

 1. Gathin23/cleanyourtv  match 0.57  +1441 stars (snapshot)  [Python]
    Debloat any Android or Google TV over Wi-Fi and get an Apple TV-style home.
 2. humblemuzzu/dumbtv  match 0.52  [Java]
    Take the ads, tracking and clutter out of your Fire TV over ADB, no root. Every step can be undone. ...
```

It searches every repo in the database, not only the trending ones, and ranks by `match` (cosine similarity, -1
to 1). Repos that gained stars in the window show them; the others show none. The text searched is each repo's
name, description, topics and language.

The model is [`minishlab/potion-base-8M`](https://huggingface.co/minishlab/potion-base-8M) (model2vec, about 30
MB), downloaded from Hugging Face on the first search and cached in `~/.cache/huggingface`; after that, search
works offline and nothing leaves your machine. It embeds a thousand repos in under a tenth of a second, so
nothing is indexed or stored: every search reads the current data.

## UI

```bash
.venv/bin/pip install -e ".[ui]"
.venv/bin/hotrepos ui            # http://127.0.0.1:8501
```

A Streamlit page with Trending, Breakouts and Search tabs, filters for window, language and topic, and a detail
view (stars per day, score parts) when you select a row. The Search tab needs the search extra too:
`pip install -e ".[ui,search]"`.

## Website

[hotrepos.deepairesearch.dev](https://hotrepos.deepairesearch.dev) is a free static site: Trending, Breakouts,
semantic Search and a 14-day chart per repo, the same numbers as the CLI. No server runs it:

- A GitHub Actions workflow (`.github/workflows/update-site.yml`) runs `hotrepos update` every hour, keeps the
  database as an asset of this repo's `data` release, and runs `hotrepos export site`.
- `hotrepos export site` writes `site/data.json` and the search model (`site/model/`, about 7 MB).
  The workflow passes `--previous` with the live `data.json`, so the board's Status column shows how each repo
  moved since the last hourly board.
- Cloudflare serves `site/` as a static-assets Worker (`wrangler.jsonc`). Search runs in the visitor's browser
  (`site/search.js`), with the model `hotrepos search` uses.

Free on both sides: Actions minutes are free for public repos, and Cloudflare doesn't charge for static-asset
requests. The GitHub token stays a repository secret; the site only serves files.

**One-time setup**

1. **Cloudflare API token.** In the Cloudflare dashboard open **My Profile > API Tokens > Create Token**, use the
   **Edit Cloudflare Workers** template, set Account Resources to your account and Zone Resources to
   `deepairesearch.dev`, and create it.
2. **Account ID.** Cloudflare dashboard > **Workers & Pages**: copy the Account ID on the right.
3. **GitHub secrets.** In this repo on GitHub: **Settings > Secrets and variables > Actions > New repository
   secret**. Add `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Optional but recommended:
   `HOTREPOS_GITHUB_TOKEN`, a token made as in "GitHub token" above (5,000 API requests an hour instead of the
   workflow's 1,000, so more repos get exact counts).
4. **First run.** **Actions > Update site > Run workflow.** The first run builds the database from scratch (about
   15-30 minutes); later runs take a few minutes. The first deploy creates `hotrepos.deepairesearch.dev`. If it
   fails because that hostname already has a DNS record, delete the record and run the workflow again.

**Good to know**

- GitHub can start scheduled runs 5-20 minutes late; the page says how old its data is.
- GitHub pauses scheduled workflows in a repo with no commits for 60 days. If the site stops updating, open
  **Actions > Update site** and choose **Enable workflow**.
- Preview locally: `hotrepos export site && python3 -m http.server -d site 8000`, then open http://localhost:8000.
- The link-preview image `site/og.png` is rendered from `tools/og-card.html`; after editing it, run
  `python3 tools/render_og.py` (needs Google Chrome).

**Your own server instead.** `hotrepos ui --host 0.0.0.0` serves the Streamlit UI to the network.
`docker-compose.yml` runs it with an hourly updater and a Cloudflare Tunnel (`cp .env.example .env`, fill in the
tokens, `docker compose up -d --build`); `deploy/systemd/` has units for servers without Docker.

## Agent tools (MCP)

`trending(window, language, topic, limit, include_lists)`, `breakouts(limit)`,
`search(query, window, limit, include_lists)` (needs the search extra), `explain(repo)`, `data_status()`.

```bash
claude mcp add hot-repos --scope user -- ~/Dev/hot-repos/.venv/bin/hotrepos serve
```

## Troubleshooting

| Message | Fix |
|---|---|
| `GitHub rejected GITHUB_TOKEN (401 Bad credentials)` | The token was copied incompletely or has expired. Copy it again, or create a new one. |
| `GitHub API 403 on .../stargazers: Resource not accessible by personal access token` | Edit the token: set Repository access to **Public repositories**, or use a classic token with no scopes. |
| `GitHub API 403 ...: ...SAML enforcement...` | That organization requires SSO: on the token's page, choose **Configure SSO** and authorize it. |
| `GitHub secondary rate limit: wait N seconds` | GitHub asked for a pause. Run again after the wait. |
| `GitHub rate limit reached` | Out of requests for this hour. Without a token that's 60; set one for 5,000. |
| `Semantic search needs the search extra` | Run `.venv/bin/pip install -e ".[search]"`. |
| `Port 8501 is in use` | The UI is already running at http://127.0.0.1:8501. Use it, stop it, or pass `--port 8502`. |
| UI says "GitHub token: not set" | Restart the UI from a terminal where `echo ${#GITHUB_TOKEN}` prints more than 0. |

When GitHub refuses the stargazer list for any other reason, `measure` prints GitHub's message once and
carries on with star-count snapshots, so a run still produces data.

## Tests

```bash
.venv/bin/python -m unittest discover -s tests -t .
```

## License

[MIT](LICENSE)

## Not built yet

Hacker News and Reddit mentions, fake-star detection, LLM summaries and "why it's hot", personal interests and
feedback, and a daily digest. See the design notes in the original proposal.
