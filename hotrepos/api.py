"""Local read-only HTTP API for the hot-repos Chrome extension, on 127.0.0.1 only.

GET /api/trending?window=7d&language=&topic=&limit=20&include_lists=0
GET /api/breakouts?limit=10
GET /api/search?q=...&window=7d&limit=10&include_lists=0
GET /api/status

Lists answer {"rows": [...], "note": "Last 7 days up to ...", "warning": ""}; errors answer {"error": "..."}.
No CORS headers are sent: the extension reads it through its host permission, and a web page's request is refused.
"""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import cli, db, score, search

DEFAULT_PORT = 8765


class BadRequest(ValueError):
    pass


def _limit(q, default):
    try:
        n = int(q.get('limit', default))
    except ValueError:
        raise BadRequest('limit must be a whole number') from None
    if not 1 <= n <= 100:
        raise BadRequest('limit must be between 1 and 100')
    return n


def _window(q):
    window = q.get('window', '7d')
    if window not in score.WINDOWS:
        raise BadRequest(f"window must be one of {', '.join(score.WINDOWS)}")
    return window


def _flag(q, name):
    return q.get(name, '').lower() in ('1', 'true', 'yes')


def _listing(rows, window):
    scored = next((r for r in rows if r.get('window_end')), None)
    if not scored:
        return {'rows': rows, 'note': None, 'warning': ''}
    note, warning = score.window_note(window, scored['window_end'], hours_loaded=scored['window_hours_loaded'])
    return {'rows': rows, 'note': note, 'warning': warning}


def answer(path, q):
    """(HTTP status, JSON body) for one request. `q` maps each query parameter to its last value."""
    conn = db.connect()
    try:
        if path == '/api/trending':
            window = _window(q)
            rows = score.trending(conn, window, q.get('language') or None, q.get('topic') or None, _limit(q, 20),
                                  _flag(q, 'include_lists'))
            return 200, _listing(rows, window)
        if path == '/api/breakouts':
            return 200, _listing(score.breakouts(conn, _limit(q, 10)), '7d')
        if path == '/api/search':
            query = q.get('q', '').strip()
            if not query:
                raise BadRequest('q, the text to search for, is required')
            window = _window(q)
            return 200, _listing(search.search(conn, query, window, _limit(q, 10), _flag(q, 'include_lists')), window)
        if path == '/api/status':
            return 200, cli.status(conn)
        return 404, {'error': f'No such endpoint: {path}'}
    except BadRequest as e:
        return 400, {'error': str(e)}
    except search.SearchUnavailable as e:
        return 503, {'error': str(e)}
    finally:
        conn.close()


class Handler(BaseHTTPRequestHandler):
    def allowed(self):
        port = self.server.server_address[1]
        if self.headers.get('Host') not in (f'127.0.0.1:{port}', f'localhost:{port}'):
            return False  # DNS rebinding: a web page's own hostname pointed at 127.0.0.1
        origin = self.headers.get('Origin')
        return origin is None or origin.startswith('chrome-extension://')

    def do_GET(self):
        if not self.allowed():
            return self.send(403, {'error': 'Only the hot-repos extension and local tools may use this API.'})
        url = urlparse(self.path)
        q = {k: v[-1] for k, v in parse_qs(url.query).items()}
        try:
            self.send(*answer(url.path, q))
        except Exception as e:  # keep serving; say what broke instead of dropping the connection
            self.send(500, {'error': f'{type(e).__name__}: {e}'})

    def send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, fmt, *args):
        pass  # one line per popup open would flood the log


def make_server(port=DEFAULT_PORT):
    return ThreadingHTTPServer(('127.0.0.1', port), Handler)


def serve(port=DEFAULT_PORT):
    server = make_server(port)
    print(f'hot-repos API on http://127.0.0.1:{server.server_address[1]}/api/', flush=True)
    server.serve_forever()
