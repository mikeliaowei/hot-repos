import base64
import json
import os
import tempfile
import unittest
from unittest import mock

try:
    import numpy as np
except ImportError:  # numpy comes with the search extra
    np = None

from hotrepos import cli, db, export, score
from tests.test_hotrepos import add_measured, repo


class FakeTokenizer:
    def get_vocab(self):
        return {'[PAD]': 0, '[UNK]': 1, 'fast': 2, '##er': 3}


class FakeModel:
    """Stands in for model2vec's StaticModel: 4 tokens, 3 dimensions."""
    tokenizer = FakeTokenizer()
    weights = None
    token_mapping = None

    @property
    def embedding(self):
        return np.array([[0, 0, 0], [0, 0, 0], [1, 2, 3], [-4, 0, 0.5]], dtype=np.float32)

    def encode(self, texts):
        return np.array([[len(t), 1, 0] for t in texts], dtype=np.float32)


@unittest.skipIf(np is None, 'numpy not installed (pip install -e ".[search]")')
class ExportTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = os.path.join(tmp.name, 'site')
        self.conn = db.connect(':memory:')
        now = db.now_utc()
        db.upsert_repo(self.conn, repo('a/fast', 900, created_days_ago=20, now=now))
        db.upsert_repo(self.conn, repo('b/steady', 50_000, now=now))
        db.upsert_repo(self.conn, repo('c/awesome-things', 800, topics='awesome-list', now=now))
        add_measured(self.conn, 'a/fast', [5] * 7 + [50] * 7, now=now)
        add_measured(self.conn, 'b/steady', [40] * 14, now=now)
        add_measured(self.conn, 'c/awesome-things', [30] * 14, now=now)
        self.conn.commit()

    def run_export(self):
        export.export(self.conn, self.out, model=FakeModel())
        with open(os.path.join(self.out, 'data.json')) as f:
            return json.load(f)

    def test_trending_matches_what_the_cli_computes_and_keeps_lists_flagged(self):
        data = self.run_export()
        for window in score.WINDOWS:
            expected = score.trending(self.conn, window, limit=1000, include_lists=True)
            rows = data['trending'][window]
            self.assertEqual([data['repos'][r['i']]['name'] for r in rows], [r['name'] for r in expected])
            first, want = rows[0], expected[0]
            self.assertEqual((first['stars_gained'], first['source'], first['hot_score']),
                             (want['stars_gained'], want['source'], want['hot_score']))
            self.assertEqual(data['windows'][window]['end'], want['window_end'])
            self.assertEqual(data['windows'][window]['hours'], score.WINDOWS[window])
        flags = {r['name']: r['flags'] for r in data['repos']}
        self.assertEqual(flags['c/awesome-things'], ['list'])

    def test_search_results_below_the_trending_cut_keep_their_star_numbers(self):
        with mock.patch.object(export, 'TRENDING_ROWS', 1):
            data = self.run_export()
        for window in score.WINDOWS:
            self.assertEqual(len(data['trending'][window]), 1)
            listed = {e['i'] for e in data['trending'][window]} | {e['i'] for e in data['more_stats'][window]}
            want = {r['name'] for r in score.compute(self.conn, window)}
            self.assertEqual({data['repos'][i]['name'] for i in listed}, want)

    def test_breakouts_and_stars_per_day(self):
        data = self.run_export()
        self.assertEqual([data['repos'][r['i']]['name'] for r in data['breakouts']],
                         [r['name'] for r in score.breakouts(self.conn, 50)])
        fast = next(r for r in data['repos'] if r['name'] == 'a/fast')
        self.assertEqual(fast['days']['source'], 'measured')
        self.assertEqual(sum(fast['days']['stars'].values()), 5 * 7 + 50 * 7)

    def test_repo_vectors_are_unit_length_int8_with_a_scale_each(self):
        data = self.run_export()
        v = data['vectors']
        q = np.frombuffer(base64.b64decode(v['data']), dtype=np.int8).reshape(-1, v['dim']).astype(np.float32)
        scales = np.frombuffer(base64.b64decode(v['scales']), dtype='<f4')
        self.assertEqual(q.shape, (len(data['repos']), 3))
        vectors = q * scales[:, None]
        np.testing.assert_allclose(np.linalg.norm(vectors, axis=1), 1, atol=0.02)

    def test_model_files_are_the_effective_token_table(self):
        self.run_export()
        model = os.path.join(self.out, 'model')
        with open(os.path.join(model, 'vocab.txt')) as f:
            self.assertEqual(f.read().split('\n'), ['[PAD]', '[UNK]', 'fast', '##er'])
        with open(os.path.join(model, 'meta.json')) as f:
            meta = json.load(f)
        self.assertEqual((meta['dim'], meta['unk_id']), (3, 1))
        with open(os.path.join(model, 'embeddings.i8'), 'rb') as f:
            q = np.frombuffer(f.read(), dtype=np.int8).reshape(4, 3).astype(np.float32)
        with open(os.path.join(model, 'scales.f32'), 'rb') as f:
            scales = np.frombuffer(f.read(), dtype='<f4')
        np.testing.assert_allclose(q * scales[:, None], FakeModel().embedding, atol=0.05)

    def test_previous_export_gives_each_trending_row_its_previous_rank(self):
        first = self.run_export()
        names = [first['repos'][e['i']]['name'] for e in first['trending']['7d']]
        # Pretend last hour's board had the order reversed and lacked the top repo.
        previous = {'generated_at': '2026-12-18T00:15:00+00:00', 'repos': [{'name': n} for n in names],
                    'trending': {'7d': [{'i': i} for i in reversed(range(1, len(names)))], '1d': []}}
        path = os.path.join(os.path.dirname(self.out), 'previous.json')
        with open(path, 'w') as f:
            json.dump(previous, f)
        export.export(self.conn, self.out, model=FakeModel(), previous=path)
        with open(os.path.join(self.out, 'data.json')) as f:
            data = json.load(f)
        self.assertEqual(data['previous_at'], '2026-12-18T00:15:00+00:00')
        ranks = {data['repos'][e['i']]['name']: e['prev_rank'] for e in data['trending']['7d']}
        expected = {n: len(names) - k for k, n in enumerate(names)}
        expected[names[0]] = None  # not on last hour's board: new entry
        self.assertEqual(ranks, expected)
        self.assertTrue(all(e['prev_rank'] is None for e in data['trending']['1d']))

    def test_missing_or_broken_previous_export_is_ignored(self):
        for previous in (None, os.path.join(os.path.dirname(self.out), 'nope.json')):
            export.export(self.conn, self.out, model=FakeModel(), previous=previous)
            with open(os.path.join(self.out, 'data.json')) as f:
                data = json.load(f)
            self.assertIsNone(data['previous_at'])
            self.assertNotIn('prev_rank', data['trending']['7d'][0])

    def test_empty_database_exports_empty_lists(self):
        conn = db.connect(':memory:')
        export.export(conn, self.out, model=FakeModel())
        with open(os.path.join(self.out, 'data.json')) as f:
            data = json.load(f)
        self.assertEqual((data['repos'], data['trending']['7d'], data['breakouts']), ([], [], []))

    def test_cli_export_writes_into_the_directory(self):
        path = os.path.join(os.path.dirname(self.out), 'h.db')
        conn = db.connect(path)
        db.upsert_repo(conn, repo('a/x', 10))
        conn.commit()
        with mock.patch.object(export, 'load_model', return_value=FakeModel()):
            cli.main(['--db', path, 'export', self.out, '--previous', os.path.join(self.out, 'missing.json')])
        os.environ.pop('HOTREPOS_DB', None)
        self.assertTrue(os.path.isfile(os.path.join(self.out, 'data.json')))
        self.assertTrue(os.path.isfile(os.path.join(self.out, 'model', 'embeddings.i8')))


if __name__ == '__main__':
    unittest.main()
