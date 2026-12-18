"""Render tools/og-card.html to site/og.png (1200x630), the image link previews show. Needs Google Chrome.

    python3 tools/render_og.py
"""
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHROME_PATHS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', 'google-chrome', 'chromium']


def main():
    chrome = next((p for p in CHROME_PATHS if shutil.which(p) or os.path.exists(p)), None)
    if not chrome:
        sys.exit('Google Chrome not found')
    out = os.path.join(ROOT, 'site', 'og.png')
    with tempfile.TemporaryDirectory() as profile:
        subprocess.run([chrome, '--headless=new', f'--user-data-dir={profile}', '--hide-scrollbars',
                        '--window-size=1200,630', '--virtual-time-budget=3000', f'--screenshot={out}',
                        'file://' + os.path.join(ROOT, 'tools', 'og-card.html')],
                       check=True, capture_output=True)
    print(f'Wrote {out}')


if __name__ == '__main__':
    main()
