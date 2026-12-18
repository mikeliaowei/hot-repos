"""Export the database as a static website's data: `data.json`, plus the search model in `model/`.

The site (site/) reads these files and needs no server: trending, breakouts and the 14-day charts come from
data.json, and search embeds the visitor's query in the browser with the same model `hotrepos search` uses.
Vectors are stored as int8 with one float32 scale per row, a quarter of the float32 size.
"""

import base64
import json
import os
from datetime import timedelta

from . import db, score, search

TRENDING_ROWS = 500   # per window; enough for any filter the site offers
BREAKOUT_ROWS = 50
DAYS = 14


def load_model():
    return search.load_model()


def _quantize(vectors):
    """(int8 rows, float32 scale per row) with row ≈ int8 * scale."""
    import numpy as np
    vectors = np.asarray(vectors, dtype=np.float32)
    scales = np.abs(vectors).max(axis=1) / 127
    scales[scales == 0] = 1
    return np.round(vectors / scales[:, None]).astype(np.int8), scales.astype('<f4')


def _b64(array):
    return base64.b64encode(array.tobytes()).decode()


def export_model(model, out_dir):
    """The model's effective token table (embedding row per token id, weights applied), for search.js."""
    import numpy as np
    vocab = model.tokenizer.get_vocab()
    tokens = [None] * len(vocab)
    for token, i in vocab.items():
        tokens[i] = token
    ids = np.arange(len(tokens))
    table = model.embedding[ids if model.token_mapping is None else model.token_mapping[ids]].astype(np.float32)
    if model.weights is not None:
        table = table * model.weights[ids][:, None]
    q, scales = _quantize(table)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'vocab.txt'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(tokens))
    with open(os.path.join(out_dir, 'embeddings.i8'), 'wb') as f:
        f.write(q.tobytes())
    with open(os.path.join(out_dir, 'scales.f32'), 'wb') as f:
        f.write(scales.tobytes())
    with open(os.path.join(out_dir, 'meta.json'), 'w') as f:
        json.dump({'model': search.MODEL, 'dim': int(table.shape[1]), 'vocab_size': len(tokens),
                   'unk_id': vocab.get('[UNK]'), 'max_tokens': 512}, f)


def _stars_per_day(conn, names):
    """{name: {'source': 'measured'|'sampled', 'stars': {day: n}}} for the last DAYS days; exact counts win."""
    since = db.hour_key(db.now_utc() - timedelta(days=DAYS))
    out = {}
    for table in ('measured', 'sampled'):
        rows = conn.execute(f'SELECT name, substr(hour, 1, 10) day, SUM(stars) n FROM {table} '
                            'WHERE hour >= ? GROUP BY name, day ORDER BY day', (since,))
        for r in rows:
            if r['name'] in names and out.setdefault(r['name'], {'source': table, 'stars': {}})['source'] == table:
                out[r['name']]['stars'][r['day']] = r['n']
    return out


def _previous_ranks(path):
    """(generated_at, {window: {name: rank}}) from the last published data.json, or (None, None) without one."""
    try:
        with open(path, encoding='utf-8') as f:
            prev = json.load(f)
        names = [r['name'] for r in prev['repos']]
        ranks = {w: {names[e['i']]: n for n, e in enumerate(rows, 1)} for w, rows in prev['trending'].items()}
        return prev['generated_at'], ranks
    except (OSError, ValueError, KeyError, IndexError, TypeError):
        return None, None


def export(conn, out_dir, model=None, previous=None):
    """Write data.json and model/ into out_dir. `previous` is the last published data.json, so each trending row
    can carry its rank on that board (prev_rank: None for a new entry)."""
    model = model or load_model()
    previous_at, previous_ranks = _previous_ranks(previous) if previous else (None, None)
    repos, index = [], {}

    def repo_index(meta):
        if meta['name'] not in index:
            index[meta['name']] = len(repos)
            repos.append(meta)
        return index[meta['name']]

    for r in conn.execute('SELECT * FROM repos ORDER BY name'):
        repo_index({'name': r['name'], 'description': r['description'], 'language': r['language'],
                    'topics': r['topics'].split(',') if r['topics'] else [], 'total_stars': r['stars'],
                    'created_at': r['created_at'], 'flags': score.flags_for(r)})
    searchable = len(repos)  # search covers the repos table, as `hotrepos search` does

    def entry(row):
        i = repo_index({k: row[k] for k in ('name', 'description', 'language', 'topics', 'total_stars',
                                            'created_at', 'flags')})
        return {'i': i, **{k: row[k] for k in ('stars_gained', 'stars_prev_window', 'acceleration', 'source',
                                               'hot_score', 'score_parts')}}

    # trending: the top rows, ranked. more_stats: star numbers for the other searchable repos, so a search result
    # below the cut still shows what it gained.
    trending, more_stats, windows = {}, {}, {}
    for window, hours in score.WINDOWS.items():
        scored = score.compute(conn, window)
        rows = scored[:TRENDING_ROWS]
        trending[window] = [entry(r) for r in rows]
        if previous_ranks is not None:
            ranks = previous_ranks.get(window, {})
            for e, r in zip(trending[window], rows):
                e['prev_rank'] = ranks.get(r['name'])
        more_stats[window] = [entry(r) for r in scored[TRENDING_ROWS:] if r['name'] in index and index[r['name']] < searchable]
        end = rows[0]['window_end'] if rows else db.hour_key(score.data_end(conn))
        windows[window] = {'end': end, 'hours': hours, 'hours_loaded': rows[0]['window_hours_loaded'] if rows else None}
    breakouts = [entry(r) for r in score.breakouts(conn, BREAKOUT_ROWS)]

    shown = {repos[e['i']]['name'] for e in trending['7d'] + trending['1d'] + breakouts}
    days = _stars_per_day(conn, shown)
    for meta in repos:
        meta['days'] = days.get(meta['name'])

    vectors = None
    if searchable:
        rows = conn.execute('SELECT * FROM repos ORDER BY name').fetchall()
        q, scales = _quantize(search._unit(model.encode([search.repo_text(r) for r in rows])))
        vectors = {'dim': int(q.shape[1]), 'count': searchable, 'data': _b64(q), 'scales': _b64(scales)}

    status = {'repos_known': searchable,
              'repos_measured': conn.execute('SELECT COUNT(*) FROM measure_runs').fetchone()[0],
              'archive_hours': conn.execute("SELECT COUNT(*) FROM archive_hours WHERE status = 'ok'").fetchone()[0]}
    os.makedirs(out_dir, exist_ok=True)
    data = {'generated_at': db.now_utc().isoformat(timespec='seconds'), 'previous_at': previous_at,
            'stale_hours': score.STALE_HOURS,
            'windows': windows, 'status': status, 'repos': repos, 'trending': trending, 'more_stats': more_stats,
            'breakouts': breakouts,
            'vectors': vectors}
    tmp = os.path.join(out_dir, 'data.json.tmp')
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    os.replace(tmp, os.path.join(out_dir, 'data.json'))
    export_model(model, os.path.join(out_dir, 'model'))
    return data
