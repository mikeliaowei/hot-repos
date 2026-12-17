import http.client
import json
import os
import tempfile
import threading
import unittest
from unittest import mock

from hotrepos import api, db, search
from tests.test_hotrepos import add_measured, repo


class APITest(unittest.TestCase):
    """The local HTTP API the Chrome extension reads, served for real on a free loopback port."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        patch = mock.patch.dict(os.environ, {'HOTREPOS_DB': os.path.join(tmp.name, 'h.db')})
        patch.start()
        self.addCleanup(patch.stop)
        conn = db.connect()
        db.upsert_repo(conn, repo('a/fast', 900, created_days_ago=20, now=db.now_utc()))
        add_measured(conn, 'a/fast', [5] * 7 + [50] * 7, now=db.now_utc())
        conn.commit()
        conn.close()
        self.server = api.make_server(0)
        self.port = self.server.server_address[1]
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def get(self, path, headers=None):
        c = http.client.HTTPConnection('127.0.0.1', self.port, timeout=10)
        c.request('GET', path, headers=headers or {})
        r = c.getresponse()
        body = json.loads(r.read())
        c.close()
        return r.status, body, r

    def test_trending_returns_rows_and_which_hours_they_count(self):
        status, body, r = self.get('/api/trending?window=7d&limit=5')
        self.assertEqual(status, 200)
        self.assertEqual([row['name'] for row in body['rows']], ['a/fast'])
        self.assertEqual(body['rows'][0]['source'], 'measured')
        self.assertTrue(body['note'].startswith('Last 7 days up to '))
        self.assertIn('warning', body)
        self.assertIsNone(r.getheader('Access-Control-Allow-Origin'))

    def test_breakouts_and_status(self):
        status, body, _ = self.get('/api/breakouts?limit=3')
        self.assertEqual(status, 200)
        self.assertIn('rows', body)
        status, body, _ = self.get('/api/status')
        self.assertEqual(status, 200)
        self.assertEqual(body['repos_known'], 1)

    def test_empty_database_has_no_note(self):
        conn = db.connect()
        conn.execute('DELETE FROM measured')
        conn.execute('DELETE FROM repos')
        conn.commit()
        conn.close()
        status, body, _ = self.get('/api/trending')
        self.assertEqual((status, body['rows'], body['note']), (200, [], None))

    def test_search_without_the_extra_says_how_to_install_it(self):
        with mock.patch.object(search, 'load_model', side_effect=search.SearchUnavailable(search.INSTALL_HINT)):
            status, body, _ = self.get('/api/search?q=fast')
        self.assertEqual((status, body['error']), (503, search.INSTALL_HINT))

    def test_search_needs_a_query(self):
        status, body, _ = self.get('/api/search?q=')
        self.assertEqual(status, 400)
        self.assertIn('q', body['error'])

    def test_bad_parameters_are_rejected(self):
        self.assertEqual(self.get('/api/trending?window=30d')[0], 400)
        self.assertEqual(self.get('/api/trending?limit=lots')[0], 400)
        self.assertEqual(self.get('/api/nope')[0], 404)

    def test_web_pages_and_other_hosts_are_refused(self):
        # A web page's fetch carries its Origin; a DNS-rebinding page sends its own Host. Only the extension and
        # local tools get answers.
        self.assertEqual(self.get('/api/status', {'Origin': 'https://evil.example'})[0], 403)
        self.assertEqual(self.get('/api/status', {'Host': f'evil.example:{self.port}'})[0], 403)
        self.assertEqual(self.get('/api/status', {'Origin': 'chrome-extension://abcdef'})[0], 200)
        self.assertEqual(self.get('/api/status', {'Host': f'localhost:{self.port}'})[0], 200)


if __name__ == '__main__':
    unittest.main()
