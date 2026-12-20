"""site/_headers must send a Content-Security-Policy that still lets the page's own inline script run."""
import base64
import hashlib
import re
import unittest
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent / 'site'


def headers_for_all_pages():
    """The header lines under the `/*` rule in site/_headers."""
    lines, inside = {}, False
    for line in (SITE / '_headers').read_text().splitlines():
        if line and not line[0].isspace():
            inside = line.strip() == '/*'
        elif inside and ':' in line:
            name, value = line.strip().split(':', 1)
            lines[name.strip().lower()] = value.strip()
    return lines


class SiteHeadersTest(unittest.TestCase):
    def test_csp_allows_only_the_sites_own_resources(self):
        csp = headers_for_all_pages()['content-security-policy']
        directives = dict((d.split()[0], d.split()[1:]) for d in csp.split(';') if d.strip())
        self.assertEqual(directives['default-src'], ["'none'"])
        self.assertEqual(directives['frame-ancestors'], ["'none'"])
        for directive in ('script-src', 'style-src', 'connect-src', 'font-src', 'img-src'):
            self.assertIn("'self'", directives[directive], directive)
            self.assertNotIn("'unsafe-inline'", directives[directive], directive)
            self.assertNotIn("'unsafe-eval'", directives[directive], directive)

    def test_csp_hashes_match_every_inline_script(self):
        """Editing the inline script in index.html without updating its hash would silently break it."""
        csp = headers_for_all_pages()['content-security-policy']
        html = (SITE / 'index.html').read_text()
        for body in re.findall(r'<script>(.*?)</script>', html, re.S):
            digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
            self.assertIn(f"'sha256-{digest}'", csp)

    def test_basic_hardening_headers(self):
        headers = headers_for_all_pages()
        self.assertEqual(headers['x-content-type-options'], 'nosniff')
        self.assertEqual(headers['referrer-policy'], 'strict-origin-when-cross-origin')
        self.assertIn('permissions-policy', headers)


if __name__ == '__main__':
    unittest.main()
