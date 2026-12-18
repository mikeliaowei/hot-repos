// Hot Repos website: renders data.json (written hourly by `hotrepos export`) and searches it in the browser.
import { Model, decodeBase64, similarities } from './search.js';

const PAGE = 50;
const WINDOW_NAMES = { '1d': 'Last 24 hours', '7d': 'Last 7 days' };
const $ = (id) => document.getElementById(id);

const state = { tab: 'trending', window: '7d', language: '', topic: '', lists: false, q: '', shown: PAGE };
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
}

function writeUrl() {
  const p = new URLSearchParams();
  if (state.tab !== 'trending') p.set('tab', state.tab);
  if (state.window !== '7d') p.set('window', state.window);
  if (state.language) p.set('language', state.language);
  if (state.topic) p.set('topic', state.topic);
  if (state.lists) p.set('lists', '1');
  if (state.q) p.set('q', state.q);
  history.replaceState(null, '', p.size ? `?${p}` : location.pathname);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, props);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false && c !== ''));
  return node;
}

const fmt = (n) => n.toLocaleString('en-US');
const compact = (n) => (n >= 10_000 ? `${Math.round(n / 1000)}k` : fmt(n));
const hourLabel = (key) => `${key.slice(0, 10)} ${key.slice(11, 13)}:00 UTC`;
const hourDate = (key) => new Date(`${key}:00:00Z`);

function ago(date) {
  const minutes = Math.round((Date.now() - date) / 60000);
  if (minutes < 2) return 'just now';
  if (minutes < 90) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hours ago` : `${Math.round(hours / 24)} days ago`;
}

// Which hours a list counts, and a warning when the data is old or has gaps (same rules as the CLI).
function windowNote(window) {
  const w = data.windows[window];
  const note = `${WINDOW_NAMES[window]} up to ${hourLabel(w.end)}`;
  if (w.hours_loaded !== null && w.hours_loaded < 0.8 * w.hours) {
    return [note, `Only ${w.hours_loaded} of the ${w.hours} hours in this window have GH Archive data, so estimated counts are low.`];
  }
  const behindHours = (Date.now() - hourDate(w.end)) / 3600000;
  if (behindHours > data.stale_hours) {
    return [note, `The data ends ${Math.round(behindHours)} hours ago; the hourly update may be paused.`];
  }
  return [note, ''];
}

const hidden = (repo) => !state.lists && repo.flags.some((f) => ['list', 'archived', 'fork'].includes(f));

function trendingEntries() {
  const topic = state.topic.toLowerCase();
  return data.trending[state.window].filter(({ i }) => {
    const repo = data.repos[i];
    return !hidden(repo)
      && (!state.language || repo.language === state.language)
      && (!topic || repo.topics.some((t) => t.toLowerCase() === topic));
  });
}

function chart(days) {
  const end = new Date(`${data.windows['7d'].end.slice(0, 10)}T00:00:00Z`);
  const keys = [];
  for (let d = 13; d >= 0; d--) keys.push(new Date(end - d * 86400000).toISOString().slice(0, 10));
  const values = keys.map((k) => days.stars[k] || 0);
  const max = Math.max(...values, 1);
  const W = 520, H = 120, base = H - 18, slot = W / 14;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'chart');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Stars per day: ${values.join(', ')}`);
  values.forEach((v, n) => {
    const h = Math.max(v ? 2 : 0, (v / max) * (base - 4));
    const rect = document.createElementNS(svg.namespaceURI, 'rect');
    Object.entries({ x: n * slot + 4, y: base - h, width: slot - 8, height: h, rx: 3 }).forEach(([k, val]) => rect.setAttribute(k, val));
    const title = document.createElementNS(svg.namespaceURI, 'title');
    title.textContent = `${keys[n]}: ${fmt(v)}`;
    rect.append(title);
    svg.append(rect);
  });
  for (const [n, anchor] of [[0, 'start'], [13, 'end']]) {
    const t = document.createElementNS(svg.namespaceURI, 'text');
    Object.entries({ x: n === 0 ? 4 : W - 4, y: H - 4, 'text-anchor': anchor }).forEach(([k, val]) => t.setAttribute(k, val));
    t.textContent = keys[n].slice(5);
    svg.append(t);
  }
  return svg;
}

function detail(repo, entry) {
  const box = el('div', { className: 'detail' },
    el('a', { href: `https://github.com/${repo.name}`, target: '_blank', rel: 'noopener', textContent: `Open ${repo.name} on GitHub ↗` }));
  if (repo.days) {
    box.append(chart(repo.days), el('div', { className: 'muted', textContent:
      `Stars per day, last 14 days (${repo.days.source === 'measured' ? 'exact' : 'GH Archive sample, unscaled'})` }));
  }
  const facts = [];
  if (repo.created_at) facts.push(`Created ${repo.created_at.slice(0, 10)}`);
  if (repo.total_stars !== null) facts.push(`${fmt(repo.total_stars)} stars in total`);
  if (entry?.stars_prev_window !== null && entry?.stars_prev_window !== undefined) {
    facts.push(`${fmt(entry.stars_prev_window)} in the previous window`);
  }
  if (entry?.score_parts) {
    facts.push(`score ${Object.entries(entry.score_parts).map(([k, v]) => `${k} ${v}`).join(' + ')} = ${entry.hot_score}`);
  }
  box.append(el('p', { className: 'muted', textContent: facts.join(' · ') }));
  if (repo.topics.length) box.append(el('div', { className: 'topics' }, ...repo.topics.map((t) => el('span', { textContent: t }))));
  return box;
}

function row(rank, repo, entry, similarity) {
  const meta = [repo.language || 'No language'];
  if (repo.total_stars !== null) meta.push(`${compact(repo.total_stars)} total`);
  if (entry && entry.stars_prev_window !== null && entry.acceleration) meta.push(`×${entry.acceleration >= 10 ? fmt(Math.round(entry.acceleration)) : entry.acceleration} vs previous`);
  if (similarity !== undefined) meta.push(`match ${similarity.toFixed(2)}`);
  const metaEl = el('span', { className: 'meta', textContent: meta.join(' · ') });
  if (entry && entry.source !== 'measured') metaEl.append(el('span', { className: 'tag', textContent: entry.source }));
  const toggle = el('button', { className: 'row-toggle', type: 'button' },
    el('span', { className: 'rank', textContent: String(rank) }),
    el('span', { className: 'name', textContent: repo.name }),
    el('span', { className: 'stars', textContent: entry ? `+${fmt(entry.stars_gained)}` : '' }),
    metaEl,
    repo.description ? el('span', { className: 'desc', textContent: repo.description }) : null);
  toggle.setAttribute('aria-expanded', 'false');
  const li = el('li', {}, toggle);
  toggle.addEventListener('click', () => {
    const open = toggle.getAttribute('aria-expanded') === 'true';
    toggle.setAttribute('aria-expanded', String(!open));
    if (open) li.querySelector('.detail').remove();
    else li.append(detail(repo, entry));
  });
  return li;
}

function showMessage(title, text) {
  $('rows').replaceChildren();
  $('more').hidden = true;
  $('message').replaceChildren(el('strong', { textContent: title }), text);
  $('message').hidden = false;
}

function showRows(items) {
  $('message').hidden = true;
  $('rows').replaceChildren(...items.slice(0, state.shown).map((args, n) => row(n + 1, ...args)));
  $('more').hidden = items.length <= state.shown;
}

function showNote(window, prefix = '') {
  const [note, warning] = windowNote(window);
  $('note').textContent = prefix + note;
  $('warning').textContent = warning;
  $('warning').hidden = !warning;
}

async function renderSearch() {
  if (!state.q) {
    $('note').textContent = '';
    $('warning').hidden = true;
    showMessage('Search by meaning', 'Describe what a repo does in your own words and press Enter. Covers every repo tracked, not only trending ones.');
    return;
  }
  const run = ++searchRun;
  showNote(state.window, 'Stars: ');
  if (!modelPromise) {
    showMessage('Loading the search model…', 'About 7 MB, downloaded once and then cached by your browser.');
    modelPromise = Model.load('model/');
  }
  let model;
  try {
    model = await modelPromise;
  } catch (e) {
    modelPromise = null;
    if (run === searchRun) showMessage('Search is unavailable right now', String(e.message || e));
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
  const order = [...sims.keys()].sort((a, b) => sims[b] - sims[a]).filter((i) => !hidden(data.repos[i])).slice(0, 200);
  showRows(order.map((i) => [data.repos[i], stats.get(i), sims[i]]));
}

function render() {
  for (const b of document.querySelectorAll('.tabs button')) b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  for (const b of document.querySelectorAll('.seg button')) b.setAttribute('aria-checked', String(b.dataset.window === state.window));
  $('query').hidden = state.tab !== 'search';
  $('language').hidden = $('topic').hidden = state.tab !== 'trending';
  document.querySelector('.seg').hidden = state.tab === 'breakouts';
  $('query').value = state.q;
  $('language').value = state.language;
  $('topic').value = state.topic;
  $('lists').checked = state.lists;
  writeUrl();

  if (state.tab === 'search') return renderSearch();
  if (state.tab === 'breakouts') {
    showNote('7d', 'Repos under 60 days old, fastest-rising first. ');
    const items = data.breakouts.filter(({ i }) => !hidden(data.repos[i])).map((e) => [data.repos[e.i], e]);
    return items.length ? showRows(items) : showMessage('Nothing here yet', 'No young repos are speeding up in this data.');
  }
  showNote(state.window);
  const items = trendingEntries().map((e) => [data.repos[e.i], e]);
  if (items.length) return showRows(items);
  if (state.topic) return showMessage('No matches', `No trending repo has the topic tag "${state.topic}". Tags are exact, like agents. To find repos by what they do, use Search.`);
  return showMessage('Nothing here', state.language ? `No ${state.language} repos in this window.` : 'No data yet.');
}

function update(changes) {
  Object.assign(state, changes, { shown: PAGE });
  render();
}

function bind() {
  for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => update({ tab: b.dataset.tab }));
  for (const b of document.querySelectorAll('.seg button')) b.addEventListener('click', () => update({ window: b.dataset.window }));
  $('language').addEventListener('change', (e) => update({ language: e.target.value }));
  $('topic').addEventListener('change', (e) => update({ topic: e.target.value.trim() }));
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
  try {
    const res = await fetch('data.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    data = await res.json();
  } catch (e) {
    showMessage('Couldn’t load the data', `Reload the page in a minute. (${e.message || e})`);
    return;
  }
  const languages = [...new Set(data.trending['7d'].concat(data.trending['1d']).map(({ i }) => data.repos[i].language).filter(Boolean))].sort();
  $('language').append(...languages.map((l) => el('option', { value: l, textContent: l })));
  $('updated').textContent = `Updated ${ago(new Date(data.generated_at))} · ${fmt(data.status.repos_known)} repos tracked, ${fmt(data.status.repos_measured)} measured exactly`;
  render();
}

main();
