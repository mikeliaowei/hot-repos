import os
import tempfile
import unittest
from datetime import timedelta
from unittest import mock

from hotrepos import db, search

try:
    from streamlit.testing.v1 import AppTest
except ImportError:  # the UI is an optional extra
    AppTest = None

APP = os.path.join(os.path.dirname(__file__), '..', 'hotrepos', 'ui.py')


@unittest.skipIf(AppTest is None, 'streamlit not installed (pip install -e ".[ui]")')
class UITest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        os.environ['HOTREPOS_DB'] = os.path.join(self.dir.name, 'h.db')
        import streamlit as st
        st.cache_data.clear()  # cached results would leak between tests

    def tearDown(self):
        os.environ.pop('HOTREPOS_DB', None)
        self.dir.cleanup()

    def seed(self):
        conn, now = db.connect(), db.now_utc()
        db.upsert_repo(conn, {'name': 'new/rocket', 'description': 'Goes up', 'language': 'Rust', 'topics': 'agents',
                              'created_at': (now - timedelta(days=5)).isoformat(), 'stars': 900, 'forks': 1,
                              'homepage': None, 'archived': 0, 'is_fork': 0, 'updated_at': None})
        for i in range(14):
            conn.execute('INSERT INTO measured VALUES (?, ?, ?)',
                         ('new/rocket', db.hour_key(now - timedelta(days=i, hours=1)), 20))
        conn.execute("INSERT INTO measure_runs VALUES ('new/rocket', ?, 'all')", (now.isoformat(),))
        conn.commit()

    def run_app(self):
        at = AppTest.from_file(APP, default_timeout=30)
        at.run()
        self.assertFalse(at.exception, at.exception)
        return at

    def test_empty_database_shows_hint(self):
        at = self.run_app()
        self.assertIn('Nothing here yet', at.info[0].value)

    def test_lists_repo_and_filters_by_language(self):
        self.seed()
        at = self.run_app()
        df = at.dataframe[0].value
        self.assertEqual((df.iloc[0]['repo'], df.iloc[0]['stars gained'], df.iloc[0]['source']),
                         ('new/rocket', 140, 'measured'))
        self.assertEqual(at.metric[2].value, '1')  # measured exactly
        at.selectbox(key="language").select('Rust').run()
        self.assertEqual(len(at.dataframe[0].value), 1)
        at.text_input(key="topic").input('agent development').run()
        # The data is fine: say the topic matched nothing, and where searching by meaning lives.
        self.assertIn('No repo here has the topic "agent development"', at.info[0].value)
        self.assertIn('Search tab', at.info[0].value)
        self.assertNotIn('hotrepos update', at.info[0].value)

    def test_detail_view(self):
        self.seed()
        script = open(APP).read() + "\ndetail('new/rocket')\n"
        at = AppTest.from_string(script, default_timeout=30)
        at.run()
        self.assertFalse(at.exception, at.exception)
        self.assertIn('new/rocket', [s.value for s in at.subheader])
        self.assertIn('+140', [m.value for m in at.metric])

    def test_search_tab_ranks_by_meaning(self):
        self.seed()
        conn = db.connect()
        db.upsert_repo(conn, {'name': 'old/quiet', 'description': 'A quiet tool', 'language': 'Go', 'topics': '',
                              'created_at': '2020-01-01T00:00:00Z', 'stars': 40, 'forks': 0, 'homepage': None,
                              'archived': 0, 'is_fork': 0, 'updated_at': None})
        conn.commit()

        class Model:  # one dimension per word: 'quiet' matches old/quiet only
            def encode(self, texts):
                import numpy as np
                return np.array([[float('quiet' in t.lower()) + 0.01, float('up' in t.lower()) + 0.01]
                                 for t in texts])

        with mock.patch.object(search, 'load_model', return_value=Model()):
            at = self.run_app()
            at.text_input(key='query').input('quiet').run()
        self.assertFalse(at.exception, at.exception)
        df = at.dataframe[-1].value
        self.assertEqual(list(df['repo']), ['old/quiet', 'new/rocket'])
        self.assertGreater(df.iloc[0]['match'], df.iloc[1]['match'])
        self.assertEqual(df.iloc[1]['stars gained'], 140)

    def test_search_tab_without_the_extra_says_how_to_install(self):
        self.seed()
        with mock.patch.object(search, 'load_model', side_effect=search.SearchUnavailable(search.INSTALL_HINT)):
            at = self.run_app()
            at.text_input(key='query').input('quiet').run()
        self.assertIn('pip install -e ".[search]"', at.info[-1].value)


if __name__ == '__main__':
    unittest.main()
