// Popup for hot-repos: reads the local API that `hotrepos schedule on` keeps running.
const API = 'http://127.0.0.1:8765/api';
const LIMIT = 25;

const $ = (id) => document.getElementById(id);
const tabs = [...document.querySelectorAll('nav button')];
let state = { tab: 'trending', window: '7d', language: '', query: '' };
let requestId = 0;

async function loadState() {
  try {
    const { popupState } = await chrome.storage.local.get('popupState');
    if (popupState) state = { ...state, ...popupState };
  } catch {
    // storage is only a convenience; defaults work
  }
}

async function saveState() {
  try {
    await chrome.storage.local.set({ popupState: state });
  } catch {
    // ignore
  }
}

function urlFor() {
  const p = new URLSearchParams({ limit: String(LIMIT) });
  if (state.tab === 'breakouts') return `${API}/breakouts?${p}`;
  p.set('window', state.window);
  if (state.tab === 'search') {
    p.set('q', state.query);
    return `${API}/search?${p}`;
  }
  if (state.language) p.set('language', state.language);
  return `${API}/trending?${p}`;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  Object.assign(node, attrs);
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== ''));
  return node;
}

function showMessage(title, body, code) {
  $('rows').replaceChildren();
  $('note').textContent = '';
  $('warning').hidden = true;
  const box = $('message');
  box.replaceChildren(el('strong', { textContent: title }), body, code ? el('div', {}, el('code', { textContent: code })) : null);
  box.hidden = false;
}

function starsText(row) {
  if (row.stars_gained === null || row.stars_gained === undefined) return '';
  return `+${row.stars_gained.toLocaleString()}`;
}

function renderRows(rows) {
  $('message').hidden = true;
  const items = rows.map((row, i) => {
    const link = el('a', { href: row.url, target: '_blank', rel: 'noopener', textContent: row.name });
    const stars = el('span', { className: 'stars', textContent: starsText(row) });
    const bits = [row.language || '—'];
    if (row.total_stars !== null && row.total_stars !== undefined) bits.push(`${row.total_stars.toLocaleString()} total`);
    if (row.acceleration) {
      const x = row.acceleration >= 10 ? Math.round(row.acceleration) : row.acceleration;
      bits.push(`×${x.toLocaleString()} vs previous`);
    }
    if (row.similarity !== undefined) bits.push(`match ${row.similarity.toFixed(2)}`);
    const meta = el('div', { className: 'meta', textContent: bits.join(' · ') });
    if (row.source && row.source !== 'measured') {
      meta.append(el('span', { className: 'tag', textContent: row.source, title: 'How this number was obtained' }));
    }
    const desc = row.description ? el('div', { className: 'desc', textContent: row.description }) : null;
    return el('li', {}, el('span', { className: 'rank', textContent: String(i + 1) }),
      el('div', {}, el('div', { className: 'title' }, link, stars), meta, desc));
  });
  $('rows').replaceChildren(...items);
}

async function refresh() {
  if (state.tab === 'search' && !state.query.trim()) {
    showMessage('Search by meaning', document.createTextNode(
      'Describe what a repo does, in your own words, and press Enter.'));
    return;
  }
  const id = ++requestId;
  $('note').textContent = 'Loading…';
  let res;
  try {
    res = await fetch(urlFor(), { cache: 'no-store' });
  } catch {
    if (id !== requestId) return;
    showMessage('hot-repos isn’t running',
      document.createTextNode('Start the local API (and hourly updates) once in a terminal:'),
      '~/Dev/hot-repos/.venv/bin/hotrepos schedule on');
    return;
  }
  let body;
  try {
    body = await res.json();
  } catch {
    body = { error: `Unexpected reply (HTTP ${res.status})` };
  }
  if (id !== requestId) return;  // a newer request replaced this one
  if (!res.ok) {
    showMessage('Couldn’t load', document.createTextNode(body.error || `HTTP ${res.status}`));
    return;
  }
  if (!body.rows.length) {
    const empty = state.tab === 'search' ? 'No repos match that yet.' :
      state.language ? `No ${state.language} repos in this window.` : 'No data yet. The next scheduled update will fill it.';
    showMessage('Nothing here', document.createTextNode(empty));
    return;
  }
  $('note').textContent = body.note ? (state.tab === 'search' ? `Stars: ${body.note}` : body.note) : '';
  $('warning').textContent = body.warning || '';
  $('warning').hidden = !body.warning;
  renderRows(body.rows);
}

function applyStateToControls() {
  for (const b of tabs) b.setAttribute('aria-selected', String(b.dataset.tab === state.tab));
  $('query').hidden = state.tab !== 'search';
  $('language').hidden = state.tab !== 'trending';
  $('window').hidden = state.tab === 'breakouts';
  $('window').value = state.window;
  $('language').value = state.language;
  $('query').value = state.query;
  if (state.tab === 'search') $('query').focus();
}

async function update(changes) {
  state = { ...state, ...changes };
  applyStateToControls();
  await saveState();
  await refresh();
}

for (const b of tabs) b.addEventListener('click', () => update({ tab: b.dataset.tab }));
$('window').addEventListener('change', (e) => update({ window: e.target.value }));
$('language').addEventListener('change', (e) => update({ language: e.target.value.trim() }));
$('controls').addEventListener('submit', (e) => {
  e.preventDefault();
  update({ query: $('query').value.trim(), language: $('language').value.trim() });
});

(async () => {
  await loadState();
  applyStateToControls();
  await refresh();
})();
