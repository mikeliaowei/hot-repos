// Hot Repos website: renders data.json (written hourly by `hotrepos export`) as a live board, and searches it in the browser.
import { Model, decodeBase64, similarities } from './search.js';

const PAGE = 50;
const WINDOW_NAMES = { '1d': 'Last 24 hours', '7d': 'Last 7 days' };
// A rank jump is lit when it covers at least 20% of the old position and 3 places: 9 -> 6 counts, 300 -> 297 doesn't.
const litMove = (from, by) => by >= Math.max(3, Math.ceil(from * 0.2));
const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';

const state = { tab: 'trending', window: '7d', language: '', topic: '', lists: false, q: '', sort: 'total', searchSort: '', shown: PAGE };
// Total stars is the default order; '' is the list's own ranking (heat, or speed-up on Breakouts).
const SORTS = { gained: 'Sorted by stars gained', total: 'Sorted by total stars' };
// Search keeps its own order, closest match first by default; '' means that order.
const sortKey = () => (state.tab === 'search' ? state.searchSort : state.sort);
const setSort = (value) => (state.tab === 'search' ? { searchSort: value } : { sort: value });
// Similarity cut-offs for the match labels. Re-sorted search results keep Strong and Good matches only.
const STRONG_MATCH = 0.45;
const GOOD_MATCH = 0.3;
let data;
let vectors;       // { rows: Int8Array, scales: Float32Array, dim }
let modelPromise;  // loaded on the first search
let searchRun = 0;

function readUrl() {
  const p = new URLSearchParams(location.search);
  if (['trending', 'breakouts', 'search'].includes(p.get('tab'))) state.tab = p.get('tab');
  if (WINDOW_NAMES[p.get('window')]) state.window = p.get('window');
  state.language = p.get('language') || '';
  state.topic = p.get('topic') || '';
  state.lists = p.get('lists') === '1';
  state.q = p.get('q') || '';
  const sort = p.get('sort');
  if (state.tab === 'search') state.searchSort = SORTS[sort] ? sort : '';
  else state.sort = sort === 'heat' ? '' : SORTS[sort] ? sort : 'total';
}

function writeUrl() {
  const p = new URLSearchParams();
  if (state.tab !== 'trending') p.set('tab', state.tab);
  if (state.window !== '7d') p.set('window', state.window);
  if (state.language) p.set('language', state.language);
  if (state.topic) p.set('topic', state.topic);
  if (state.lists) p.set('lists', '1');
  if (state.q) p.set('q', state.q);
  if (state.tab === 'search') {
    if (state.searchSort) p.set('sort', state.searchSort);
  } else if (state.sort !== 'total') p.set('sort', state.sort || 'heat');
  history.replaceState(null, '', p.size ? `?${p}` : location.pathname);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function arrow(up) {
  const svg = svgEl('svg', { viewBox: '0 0 8 8', 'aria-hidden': 'true' });
  svg.append(svgEl('path', { d: up ? 'M4 1 7.5 7h-7z' : 'M4 7 .5 1h7z', fill: 'currentColor' }));
  return svg;
}

const fmt = (n) => n.toLocaleString('en-US');
const compact = (n) => (n >= 10_000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}k` : fmt(n));
const hourDate = (key) => new Date(`${key}:00:00Z`);
const utcTime = (date) => `${date.toISOString().slice(11, 16)} UTC`;
const shortDate = (date) => date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function ago(date) {
  const minutes = Math.round((Date.now() - date) / 60000);
  if (minutes < 2) return 'just now';
  if (minutes < 90) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

// Which hours a list counts, and a warning when the data is old or has gaps (same rules as the CLI).
function windowNote(window) {
  const w = data.windows[window];
  const end = hourDate(w.end);
  const note = `${WINDOW_NAMES[window]} to ${shortDate(end)} ${utcTime(end)}`;
  if (w.hours_loaded !== null && w.hours_loaded < 0.8 * w.hours) {
    return [note, `Only ${w.hours_loaded} of the ${w.hours} hours in this window have GH Archive data, so estimated counts are low.`];
  }
  const behindHours = (Date.now() - end) / 3600000;
  if (behindHours > data.stale_hours) {
    return [note, `The data ends ${Math.round(behindHours)} hours ago; the hourly update may be paused.`];
  }
  return [note, ''];
}

const hidden = (repo) => !state.lists && repo.flags.some((f) => ['list', 'archived', 'fork'].includes(f));

// The rows of a ranked list that pass the language, topic and lists filters.
function filtered(entries) {
  const topic = state.topic.toLowerCase();
  return entries.filter(({ i }) => {
    const repo = data.repos[i];
    return !hidden(repo)
      && (!state.language || repo.language === state.language)
      && (!topic || repo.topics.some((t) => t.toLowerCase() === topic));
  });
}

// Board position of each repo in a window (1-based), before any filter.
const boardRank = { '1d': new Map(), '7d': new Map() };

// How a repo moved since the last hourly board.
function movement(entry) {
  if (!data.previous_at || !entry || !('prev_rank' in entry)) return null;
  const now = boardRank[state.window].get(entry.i);
  if (entry.prev_rank === null) return { kind: 'new', text: 'New', title: 'Not on the board an hour ago' };
  const delta = entry.prev_rank - now;
  const title = `Board position ${now}, was ${entry.prev_rank}`;
  if (delta === 0) return { kind: 'quiet', title };
  return { kind: delta > 0 ? 'up' : 'down', delta: Math.abs(delta), title };
}

// The rank cell: the position, and under it how far the repo moved since the last update (nothing when it held).
function rankCell(rank, entry, n) {
  const td = el('td', { className: 'rk' }, el('span', { className: 'pos', textContent: String(rank) }));
  // Arrows follow the heat ranking, so they would mislead once the board is re-sorted.
  const m = state.tab === 'trending' && !state.sort ? movement(entry) : null;
  if (!m || m.kind === 'quiet') return td;
  const lit = m.kind === 'new' || (m.kind === 'up' && litMove(entry.prev_rank, m.delta));
  const mark = el('span', { className: `move ${m.kind}${lit ? ' lit' : ''}`, title: m.title });
  if (m.kind === 'new') mark.append('New');
  else mark.append(el('span', { className: 'sr', textContent: m.kind === 'up' ? 'up ' : 'down ' }), arrow(m.kind === 'up'), String(m.delta));
  if (lit && m.kind !== 'new') mark.append(el('span', { className: 'sr', textContent: ', a big jump' }));
  mark.style.setProperty('--n', n);
  td.append(mark);
  return td;
}

const ageDays = (repo) => (repo.created_at ? Math.max(0, Math.floor((Date.now() - new Date(repo.created_at)) / 86400000)) : null);
const ageText = (days) => (days === 0 ? 'Created today' : days === 1 ? '1 day old' : `${days} days old`);
const ratio = (x) => (x >= 10 ? fmt(Math.round(x)) : String(Math.round(x * 10) / 10));

// One plain reason under each gain: why the repo sits where it does.
function reason(repo, entry, similarity) {
  if (state.tab === 'search') {
    const label = similarity >= STRONG_MATCH ? 'Strong match' : similarity >= GOOD_MATCH ? 'Good match' : 'Loose match';
    return { text: label, title: `How close the description is to your search: ${similarity.toFixed(2)} on a 0 to 1 scale` };
  }
  if (!entry) return null;
  const window = state.tab === 'breakouts' ? '7d' : state.window;
  const before = window === '1d' ? 'yesterday' : 'last week';
  const age = ageDays(repo);
  const title = age === null ? undefined : ageText(age);
  if (age !== null && age < (window === '1d' ? 1 : 7) && state.tab === 'trending') return { text: ageText(age) };
  const prev = entry.stars_prev_window;
  if (prev === null) return age !== null && age < 30 ? { text: ageText(age) } : null;
  if (prev === 0) return { text: `From 0 ${before}`, title };
  const x = entry.stars_gained / prev;
  if (x >= 1.5) return { text: `×${ratio(x)} vs ${before}`, title };
  if (x <= 0.67) return { text: `Slowing down`, title: `${fmt(prev)} ${before}` };
  return { text: `Steady pace`, title: `${fmt(prev)} ${before}` };
}

function chart(days) {
  const end = new Date(`${data.windows['7d'].end.slice(0, 10)}T00:00:00Z`);
  const keys = [];
  for (let d = 13; d >= 0; d--) keys.push(new Date(end - d * 86400000).toISOString().slice(0, 10));
  const values = keys.map((k) => days.stars[k] || 0);
  const max = Math.max(...values, 1);
  const W = 520, H = 128, base = H - 22, slot = W / 14;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img',
    'aria-label': `Stars per day over the last 14 days: ${values.join(', ')}` });
  svg.append(svgEl('line', { x1: 0, x2: W, y1: base + 0.5, y2: base + 0.5 }));
  const peak = values.indexOf(Math.max(...values));
  values.forEach((v, n) => {
    const h = Math.max(v ? 2 : 0, (v / max) * (base - 8));
    const rect = svgEl('rect', { x: n * slot + 5, y: base - h, width: slot - 10, height: h, rx: 1.5 });
    if (n === peak && v) rect.setAttribute('class', 'hot');
    const title = svgEl('title');
    title.textContent = `${shortDate(new Date(`${keys[n]}T00:00:00Z`))}: ${fmt(v)}`;
    rect.append(title);
    svg.append(rect);
  });
  for (const [n, anchor] of [[0, 'start'], [7, 'middle'], [13, 'end']]) {
    const t = svgEl('text', { x: n === 0 ? 4 : n === 13 ? W - 4 : n * slot + slot / 2, y: H - 4, 'text-anchor': anchor });
    t.textContent = shortDate(new Date(`${keys[n]}T00:00:00Z`));
    svg.append(t);
  }
  return svg;
}

function cell(label, value, note) {
  return el('div', {}, el('dt', { textContent: label }), el('dd', {}, value, note ? el('small', { textContent: note }) : null));
}

function pass(repo, entry, id) {
  const facts = [];
  if (entry) {
    const est = entry.source !== 'measured' ? entry.source : null;
    facts.push(cell(`Gained ${state.window === '1d' ? '24 h' : '7 days'}`, `+${fmt(entry.stars_gained)}`, est));
    facts.push(cell('Previous window', entry.stars_prev_window === null ? '—' : fmt(entry.stars_prev_window)));
    facts.push(cell('Speed-up', entry.stars_prev_window === null || !entry.acceleration ? '—'
      : `×${entry.acceleration >= 10 ? fmt(Math.round(entry.acceleration)) : entry.acceleration}`, 'vs previous'));
  }
  facts.push(cell('Total stars', repo.total_stars === null ? '—' : fmt(repo.total_stars)));
  facts.push(cell('Created', repo.created_at ? shortDate(new Date(repo.created_at)) + ` ${repo.created_at.slice(0, 4)}` : '—'));
  facts.push(cell('Language', repo.language || '—'));

  const github = el('a', { className: 'btn', href: `https://github.com/${repo.name}`, target: '_blank', rel: 'noopener' }, 'Open on GitHub');
  const ext = svgEl('svg', { viewBox: '0 0 12 12', 'aria-hidden': 'true' });
  ext.append(svgEl('path', { d: 'M4.5 1.5h6v6M10.5 1.5 4 8M8.5 7.5v3h-7v-7h3', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.4' }));
  github.append(ext);
  const actions = el('div', { className: 'actions' }, github);
  if (state.tab === 'trending' && entry?.score_parts) actions.append(el('span', { className: 'score', textContent: heatSentence(entry) }));

  const main = el('div', {}, repo.description ? el('p', { className: 'full-desc', textContent: repo.description }) : null,
    el('dl', {}, ...facts), actions);
  if (repo.description) main.querySelector('dl').style.marginTop = '14px';

  const aside = el('div', { className: 'aside' });
  if (repo.days) {
    aside.append(chart(repo.days), el('p', { className: 'chart-cap', textContent:
      `Stars per day, last 14 days. ${repo.days.source === 'measured' ? 'Exact.' : 'From the GH Archive sample, not scaled.'}` }));
  }
  if (repo.topics.length) {
    aside.append(el('div', { className: 'topics' }, ...repo.topics.map((t) => {
      const b = el('button', { type: 'button', textContent: t, title: `Show trending repos tagged ${t}` });
      b.addEventListener('click', () => update({ tab: 'trending', topic: t }));
      return b;
    })));
  }
  const tr = el('tr', { className: 'pass-row', id }, el('td', { colSpan: 5 }, el('div', { className: 'pass' }, main, aside)));
  return tr;
}

const PART_NAMES = { size_adj: 'stars gained', accel: 'speed-up', novelty: 'newness' };

// The hot score in words: what share of its heat each part gives.
function heatSentence(entry) {
  const parts = Object.entries(entry.score_parts).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const total = parts.reduce((sum, [, v]) => sum + v, 0);
  const named = parts.map(([k, v]) => `${PART_NAMES[k]} (${Math.round((v / total) * 100)}%)`);
  const list = named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
  let text = list ? `Its heat comes from ${list}.` : '';
  if (entry.score_parts.accel < 0) text += ' Fewer stars than the window before pull it down.';
  return text;
}

let rowId = 0;
let usual = null; // the source most rows shown share: said once in the status line, so only the others get a tag
function row(rank, repo, entry, similarity, n) {
  const id = `pass-${++rowId}`;
  const [owner, name] = repo.name.split('/');
  const toggle = el('button', { type: 'button' },
    el('span', { className: 'nm' }, el('span', { className: 'owner', textContent: `${owner}/` }), name),
    repo.description ? el('span', { className: 'desc', textContent: repo.description }) : null);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', id);

  const gained = el('td', { className: 'num' });
  if (entry) {
    gained.append(el('span', { className: 'gain', textContent: `+${fmt(entry.stars_gained)}` }));
    const tag = SOURCES[entry.source];
    if (tag && entry.source !== usual) gained.append(el('span', { className: 'tag', textContent: tag.tag, title: tag.title }));
  } else gained.append(el('span', { className: 'none', textContent: 'Not trending', title: 'No star gain recorded in this window' }));
  const why = reason(repo, entry, similarity);
  if (why) gained.append(el('span', { className: 'why', textContent: why.text, title: why.title || '' }));

  const tr = el('tr', { className: 'r' },
    rankCell(rank, entry, n),
    el('td', { className: 'repo' }, toggle),
    el('td', { className: 'lang', textContent: repo.language || '—' }),
    gained,
    el('td', { className: 'num tot', textContent: repo.total_stars === null ? '—' : compact(repo.total_stars) }));

  const flip = () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    tr.classList.toggle('open', !open);
    if (open) $(id)?.remove();
    else tr.after(pass(repo, entry, id));
  };
  toggle.addEventListener('click', flip);
  tr.addEventListener('click', (e) => { if (!e.target.closest('button, a')) flip(); });
  return tr;
}

function showMessage(title, text, loading = false) {
  $('rows').replaceChildren();
  $('board').hidden = true;
  $('more').hidden = true;
  const parts = [el('strong', { textContent: title }), el('p', { textContent: text })];
  if (loading) parts.push(el('span', { className: 'loading', role: 'progressbar', ariaLabel: 'Loading' }));
  $('message').replaceChildren(...parts);
  $('message').hidden = false;
}

const SOURCES = {
  estimated: { tag: 'est', title: 'Estimated from GH Archive’s sample of star events', note: 'Counts are estimated from GH Archive’s sample' },
  snapshot: { tag: 'snap', title: 'From hourly star-count snapshots', note: 'Counts come from star-count snapshots' },
  measured: { tag: 'exact', title: 'Counted from GitHub’s stargazer list', note: 'Counts are exact' },
};

function showRows(items) {
  $('message').hidden = true;
  $('board').hidden = false;
  const shown = items.slice(0, state.shown);
  // A tag on every row says nothing: name the usual source once and tag only the rows that differ.
  const counts = {};
  for (const [, entry] of shown) if (entry && SOURCES[entry.source]) counts[entry.source] = (counts[entry.source] || 0) + 1;
  const ranked = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  usual = ranked.length ? ranked[0][0] : null;
  $('basis').textContent = usual ? `${SOURCES[usual].note}${ranked.length > 1 ? ' unless tagged' : ''}` : '';
  $('basis').hidden = !usual;
  $('rows').replaceChildren(...shown.map((args, n) => row(n + 1, ...args, n)));
  $('more').hidden = items.length <= state.shown;
}

function setHeads(gained, caption) {
  $('gained-head').querySelector('button').textContent = gained;
  $('caption').textContent = caption;
  const sort = sortKey();
  $('board').classList.toggle('by-total', sort === 'total');
  $('rank-head').querySelector('button').title = state.tab === 'search' ? 'Back to closest match first' : "Back to the board's own ranking";
  for (const th of document.querySelectorAll('.board th[data-sort]')) {
    if (sort && th.dataset.sort === sort) th.setAttribute('aria-sort', 'descending');
    else th.removeAttribute('aria-sort');
  }
}

// Re-sort a list by one star number, largest first; ties keep the list's own order.
function sorted(items) {
  const sort = sortKey();
  if (!sort) return items;
  const value = sort === 'gained' ? ([, entry]) => entry?.stars_gained ?? -1 : ([repo]) => repo.total_stars ?? -1;
  return items.slice().sort((a, b) => value(b) - value(a));
}

// The status line: which hours the list counts, what it is ranked by, and (on Trending) what the arrows mean.
function showNote(window, rankedBy, moves = false) {
  const [note, warning] = windowNote(window);
  $('note').textContent = note;
  $('ranked').textContent = rankedBy;
  $('basis').hidden = true;
  $('moves').replaceChildren();
  if (sortKey()) $('ranked').textContent = SORTS[sortKey()] + (state.tab === 'search' ? ' · Strong and Good matches only' : '');
  if (moves && data.previous_at && !sortKey()) {
    $('moves').append('Arrows: rank change since the ', el('b', { textContent: utcTime(new Date(data.previous_at)) }), ' update · ',
      el('span', { className: 'key', ariaHidden: 'true' }), 'yellow: new or a big jump');
  }
  $('warning').querySelector('p').textContent = warning;
  $('warning').hidden = !warning;
}

async function renderSearch() {
  setHeads(`Gained ${state.window === '1d' ? '24h' : '7d'}`, `Repositories matching “${state.q}”`);
  if (!state.q) {
    $('note').textContent = $('ranked').textContent = '';
    $('basis').hidden = true;
    $('moves').replaceChildren();
    $('warning').hidden = true;
    showMessage('Type a description and press Enter', 'For example: debloat a smart TV, or a terminal UI for Kubernetes.');
    return;
  }
  const run = ++searchRun;
  showNote(state.window, 'Closest match first');
  if (!modelPromise) {
    showMessage('Loading the search model', 'About 7 MB, downloaded once and then kept by your browser.', true);
    modelPromise = Model.load('model/');
  }
  let model;
  try {
    model = await modelPromise;
  } catch (e) {
    modelPromise = null;
    if (run === searchRun) showMessage('Search is unavailable right now', `Reload the page to try again. (${e.message || e})`);
    return;
  }
  if (run !== searchRun) return;
  if (!vectors) {
    vectors = { rows: new Int8Array(decodeBase64(data.vectors.data)), scales: new Float32Array(decodeBase64(data.vectors.scales)), dim: data.vectors.dim };
  }
  const query = model.embed(state.q);
  if (!query.some((x) => x !== 0)) {
    showMessage('No known words', 'Try describing it differently, in English.');
    return;
  }
  const sims = similarities(query, vectors.rows, vectors.scales, vectors.dim);
  const stats = new Map(data.trending[state.window].concat(data.more_stats[state.window]).map((e) => [e.i, e]));
  let order = [...sims.keys()].sort((a, b) => sims[b] - sims[a]).filter((i) => !hidden(data.repos[i])).slice(0, 200);
  // Sorted by stars, a big repo that barely matches would bury the ones you were looking for.
  if (state.searchSort) order = order.filter((i) => sims[i] >= GOOD_MATCH);
  if (!order.length) {
    return showMessage('No strong or good matches', 'Only loose matches came up. Switch to Closest match first to see them, or describe it differently.');
  }
  showRows(sorted(order.map((i) => [data.repos[i], stats.get(i), sims[i]])));
}

const INTROS = {
  trending: ['GitHub repos gaining stars fastest', 'Measured from GH Archive and the GitHub API, updated every hour. Open any row for its 14-day history.'],
  breakouts: ['Young repos taking off', 'Repos 2 to 8 weeks old whose stars sped up the most this week. Newer repos are on Trending.'],
  search: ['Search repos by what they do', 'Describe a tool in your own words. Search covers every tracked repo, not only the trending ones.'],
};

function render() {
  const [title, sub] = INTROS[state.tab];
  document.querySelector('.intro h1').textContent = title;
  document.querySelector('.intro p').textContent = sub;
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.tab === state.tab) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  }
  for (const b of document.querySelectorAll('.seg button')) b.setAttribute('aria-pressed', String(b.dataset.window === state.window));
  $('query').closest('.field').hidden = state.tab !== 'search';
  $('language').closest('.field').hidden = $('topic').closest('.field').hidden = state.tab === 'search';
  document.querySelector('.seg').hidden = state.tab === 'breakouts';
  $('sort').options[0].textContent = { trending: 'Sort by heat', breakouts: 'Sort by speed-up', search: 'Closest match first' }[state.tab];
  $('sort').value = sortKey();
  $('query').value = state.q;
  $('language').value = state.language;
  $('topic').value = state.topic;
  $('lists').checked = state.lists;
  writeUrl();
  if (!data) return;

  if (state.tab === 'search') return renderSearch();
  const breakouts = state.tab === 'breakouts';
  const window = breakouts ? '7d' : state.window;
  if (breakouts) {
    setHeads('Gained 7d', 'Young repositories that sped up the most');
    showNote('7d', 'Ranked by speed-up since last week');
  } else {
    setHeads(`Gained ${window === '1d' ? '24h' : '7d'}`, 'Repositories gaining stars fastest');
    showNote(window, 'Ranked by heat: stars gained, speed-up and newness', true);
  }
  const items = sorted(filtered(breakouts ? data.breakouts : data.trending[window]).map((e) => [data.repos[e.i], e, undefined]));
  if (items.length) return showRows(items);
  const list = breakouts ? 'breakout' : 'trending';
  if (state.topic) return showMessage('No matches', `No ${list} repo has the topic tag “${state.topic}”. Tags are exact, like agents. To find repos by what they do, use Search.`);
  if (state.language) return showMessage('Nothing here', `No ${state.language} repos in this list right now.`);
  return showMessage('Nothing here yet', breakouts ? 'No repos 2 to 8 weeks old sped up this week.' : 'No data yet.');
}

function update(changes) {
  Object.assign(state, changes, { shown: PAGE });
  document.body.classList.remove('booting');
  render();
  if (changes.tab || changes.topic !== undefined) window.scrollTo({ top: 0 });
}

function themeNow() {
  return document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
}

function syncThemeButton() {
  $('theme').setAttribute('aria-label', `Switch to ${themeNow() === 'light' ? 'dark' : 'light'} theme`);
}

function bind() {
  $('theme').addEventListener('click', () => {
    const next = themeNow() === 'light' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch {}
    syncThemeButton();
  });
  matchMedia('(prefers-color-scheme: light)').addEventListener('change', syncThemeButton);
  syncThemeButton();
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => update({ tab: b.dataset.tab }));
  for (const b of document.querySelectorAll('.seg button')) b.addEventListener('click', () => update({ window: b.dataset.window }));
  $('language').addEventListener('change', (e) => update({ language: e.target.value }));
  $('topic').addEventListener('change', (e) => update({ topic: e.target.value.trim() }));
  $('sort').addEventListener('change', (e) => update(setSort(e.target.value)));
  // A sortable header sorts by its number; clicking the active one goes back to the list's own order.
  for (const th of document.querySelectorAll('.board th[data-sort]')) {
    th.querySelector('button').addEventListener('click', () => update(setSort(sortKey() === th.dataset.sort ? '' : th.dataset.sort)));
  }
  $('lists').addEventListener('change', (e) => update({ lists: e.target.checked }));
  // The form has two text fields and no submit button, so browsers never submit it on Enter.
  $('controls').addEventListener('submit', (e) => e.preventDefault());
  $('query').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    update({ q: $('query').value.trim() });
  });
  $('more').addEventListener('click', () => {
    state.shown += PAGE;
    render();
  });
}

async function main() {
  readUrl();
  bind();
  render();
  showMessage('Loading the board', 'Fetching the latest hourly data.', true);
  try {
    const res = await fetch('data.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (e) {
    showMessage('Couldn’t load the data', `Reload the page in a minute. (${e.message || e})`);
    return;
  }
  for (const w of Object.keys(boardRank)) data.trending[w].forEach((e, n) => boardRank[w].set(e.i, n + 1));
  const languages = [...new Set(data.trending['7d'].concat(data.trending['1d'], data.breakouts).map(({ i }) => data.repos[i].language).filter(Boolean))].sort();
  $('language').append(...languages.map((l) => el('option', { value: l, textContent: l })));
  const updated = new Date(data.generated_at);
  $('clock').replaceChildren('Updated ', el('b', { textContent: ago(updated) }), ` · ${fmt(data.status.repos_known)} repos · ${fmt(data.status.repos_measured)} exact`);
  $('clock').title = `Board generated ${updated.toISOString().slice(0, 16).replace('T', ' ')} UTC; a new one is published every hour.`;
  document.body.classList.add('booting');
  render();
}

main();
