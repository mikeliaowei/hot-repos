"""Run `hotrepos update` in the background on a schedule, as a macOS launchd job."""

import os
import plistlib
import shutil
import subprocess
import sys

from . import db

LABEL = 'io.github.hotrepos.update'


def plist_path():
    return os.path.expanduser(f'~/Library/LaunchAgents/{LABEL}.plist')


def log_path():
    return os.path.expanduser('~/.local/share/hotrepos/update.log')


def require_macos():
    if sys.platform != 'darwin':
        sys.exit('hotrepos schedule uses launchd, which only macOS has. On other systems run '
                 '`hotrepos update` from cron: see "Scheduled updates" in the README.')


def domain():
    return f'gui/{os.getuid()}'


def job(every_hours):
    # launchd starts jobs with PATH=/usr/bin:/bin:/usr/sbin:/sbin, where Homebrew's gh is missing, so the token
    # lookup (`gh auth token`) would find nothing. Put gh's directory first.
    path = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
    gh = shutil.which('gh')
    if gh:
        path.insert(0, os.path.dirname(gh))
    # GITHUB_TOKEN is deliberately not copied in: the plist is a plain-text file other programs can read.
    # Unbuffered, so the log shows progress while an update runs rather than only when it ends.
    env = {'PATH': ':'.join(dict.fromkeys(path)), 'PYTHONUNBUFFERED': '1'}
    return {
        'Label': LABEL,
        'ProgramArguments': [sys.executable, '-m', 'hotrepos.cli', '--db', os.path.abspath(db.default_path()),
                             'update'],
        'StartInterval': every_hours * 3600,
        'RunAtLoad': True,
        'EnvironmentVariables': env,
        'StandardOutPath': log_path(),
        'StandardErrorPath': log_path(),
        'ProcessType': 'Background',
    }


def plural(n):
    return f'{n} hour' if n == 1 else f'{n} hours'


def turn_on(every_hours):
    require_macos()
    path = plist_path()
    os.makedirs(os.path.dirname(path), exist_ok=True)
    os.makedirs(os.path.dirname(log_path()), exist_ok=True)
    # Unload any earlier version first; bootstrap refuses a label that is already loaded.
    subprocess.run(['launchctl', 'bootout', f'{domain()}/{LABEL}'], capture_output=True, check=False)
    with open(path, 'wb') as f:
        plistlib.dump(job(every_hours), f)
    r = subprocess.run(['launchctl', 'bootstrap', domain(), path], capture_output=True, text=True, check=False)
    if r.returncode != 0:
        sys.exit(f'launchctl could not load {path}: {(r.stderr or r.stdout).strip()}')
    print(f'Scheduled updates on: every {plural(every_hours)}, starting now. Log: {log_path()}')
    if not shutil.which('gh'):
        print('The job does not read GITHUB_TOKEN from your shell, and the gh CLI is not installed, so scheduled '
              'updates will only estimate. Install gh and run `gh auth login` (see "GitHub token" in the README).')


def turn_off():
    require_macos()
    path = plist_path()
    if not os.path.exists(path):
        print('Scheduled updates are not on.')
        return
    subprocess.run(['launchctl', 'bootout', f'{domain()}/{LABEL}'], capture_output=True, check=False)
    os.remove(path)
    print('Scheduled updates off.')


def show_status():
    require_macos()
    path = plist_path()
    if not os.path.exists(path):
        print('Scheduled updates: off. Turn on with: hotrepos schedule on')
        return
    with open(path, 'rb') as f:
        every = plistlib.load(f).get('StartInterval', 3600) // 3600
    print(f'Scheduled updates: on: every {plural(every)}. Log: {log_path()}')
