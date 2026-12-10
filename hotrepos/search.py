"""Semantic search: find repos by what they do, not only by the words they use.

A small local model (model2vec, ~30 MB, downloaded once from Hugging Face) turns each repo's name, description,
topics and language into a vector. Embedding every repo takes well under a second, so nothing is stored: each
search embeds the current repos table, and results are always in step with the data.
"""

import re

from . import score

MODEL = 'minishlab/potion-base-8M'
INSTALL_HINT = 'Semantic search needs the search extra: pip install -e ".[search]"'


class SearchUnavailable(RuntimeError):
    pass


def load_model():
    try:
        from model2vec import StaticModel
    except ImportError:
        raise SearchUnavailable(INSTALL_HINT) from None
    return StaticModel.from_pretrained(MODEL)


def repo_text(repo):
    words = re.sub(r'[-_./]+', ' ', repo['name'])
    topics = (repo['topics'] or '').replace(',', ', ').replace('-', ' ')
    return '. '.join(p for p in (words, repo['description'], topics, repo['language']) if p)


def _unit(vectors):
    import numpy as np
    vectors = np.asarray(vectors, dtype=np.float32)
    return vectors / np.clip(np.linalg.norm(vectors, axis=-1, keepdims=True), 1e-9, None)


def _unscored(repo, window):
    """A repo with no star velocity in the window: its metadata, and None for every window number."""
    return {
        'name': repo['name'], 'url': f"https://github.com/{repo['name']}", 'window': window, 'window_end': None,
        'window_hours_loaded': None, 'stars_gained': None, 'stars_prev_window': None, 'acceleration': None,
        'source': None, 'total_stars': repo['stars'], 'description': repo['description'],
        'language': repo['language'], 'topics': repo['topics'].split(',') if repo['topics'] else [],
        'created_at': repo['created_at'], 'flags': score.flags_for(repo), 'hot_score': None, 'score_parts': None,
    }


def search(conn, query, window='7d', limit=10, include_lists=False):
    """Repos most similar in meaning to `query`, best first. Each row has the `trending` fields for `window`
    (None when the repo gained no stars in it) plus `similarity`, the cosine similarity from -1 to 1."""
    repos = conn.execute('SELECT * FROM repos').fetchall()
    if not repos:
        return []
    model = load_model()
    similarity = _unit(model.encode([repo_text(r) for r in repos])) @ _unit(model.encode([query]))[0]
    scored = {r['name']: r for r in score.compute(conn, window)}
    out = []
    for i in similarity.argsort()[::-1]:
        repo = repos[i]
        row = scored.get(repo['name']) or _unscored(repo, window)
        if not include_lists and set(row['flags']) & {'list', 'archived', 'fork'}:
            continue
        out.append({**row, 'similarity': round(float(similarity[i]), 3)})
        if len(out) >= limit:
            break
    return out
