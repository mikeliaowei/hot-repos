"""Run `hotrepos update` in the background on a schedule, and keep the Chrome extension's local API running, as
macOS launchd jobs."""

import os
import plistlib
import shutil
import subprocess
import sys

from . import api, db

LABEL = 'io.github.hotrepos.update'
API_LABEL = 'io.github.hotrepos.api'


def plist_path(label=LABEL):
    return os.path.expanduser(f'~/Library/LaunchAgents/{label}.plist')


def log_path(name='update'):
    return os.path.expanduser(f'~/.local/share/hotrepos/{name}.log')


def api_url():
    return f'http://127.0.0.1:{api.DEFAULT_PORT}'


def require_macos():
    if sys.platform != 'darwin':
        sys.exit('hotrepos schedule uses launchd, which only macOS has. On other systems run '
                 '`hotrepos update` from cron: see "Scheduled updates" in the README.')


def domain():
    return f'gui/{os.getuid()}'


def command(*args):
    return [sys.executable, '-m', 'hotrepos.cli', '--db', os.path.abspath(db.default_path()), *args]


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
        'ProgramArguments': command('update'),
        'StartInterval': every_hours * 3600,
        'RunAtLoad': True,
        'EnvironmentVariables': env,
        'StandardOutPath': log_path(),
        'StandardErrorPath': log_path(),
        'ProcessType': 'Background',
    }


def api_job():
    # KeepAlive restarts the API if it exits; RunAtLoad starts it at login.
    return {
        'Label': API_LABEL,
        'ProgramArguments': command('api', '--port', str(api.DEFAULT_PORT)),
        'KeepAlive': True,
        'RunAtLoad': True,
        'EnvironmentVariables': {'PATH': '/usr/bin:/bin:/usr/sbin:/sbin', 'PYTHONUNBUFFERED': '1'},
        'StandardOutPath': log_path('api'),
        'StandardErrorPath': log_path('api'),
        'ProcessType': 'Background',
    }


def install(spec):
    path = plist_path(spec['Label'])
    # Unload any earlier version first; bootstrap refuses a label that is already loaded.
    subprocess.run(['launchctl', 'bootout', f"{domain()}/{spec['Label']}"], capture_output=True, check=False)
    with open(path, 'wb') as f:
        plistlib.dump(spec, f)
    r = subprocess.run(['launchctl', 'bootstrap', domain(), path], capture_output=True, text=True, check=False)
    if r.returncode != 0:
        sys.exit(f'launchctl could not load {path}: {(r.stderr or r.stdout).strip()}')


def uninstall(label):
    path = plist_path(label)
    if not os.path.exists(path):
        return False
    subprocess.run(['launchctl', 'bootout', f'{domain()}/{label}'], capture_output=True, check=False)
    os.remove(path)
    return True


def plural(n):
    return f'{n} hour' if n == 1 else f'{n} hours'


def turn_on(every_hours):
    require_macos()
    os.makedirs(os.path.dirname(plist_path()), exist_ok=True)
    os.makedirs(os.path.dirname(log_path()), exist_ok=True)
    install(job(every_hours))
    install(api_job())
    print(f'Scheduled updates on: every {plural(every_hours)}, starting now. Log: {log_path()}')
    print(f'Extension API on at {api_url()} (for the Chrome extension in extension/).')
    if not shutil.which('gh'):
        print('The job does not read GITHUB_TOKEN from your shell, and the gh CLI is not installed, so scheduled '
              'updates will only estimate. Install gh and run `gh auth login` (see "GitHub token" in the README).')


def turn_off():
    require_macos()
    removed = [uninstall(LABEL), uninstall(API_LABEL)]
    print('Scheduled updates and extension API off.' if any(removed) else 'Scheduled updates are not on.')


def show_status():
    require_macos()
    path = plist_path()
    if not os.path.exists(path):
        print('Scheduled updates: off. Turn on with: hotrepos schedule on')
        return
    with open(path, 'rb') as f:
        every = plistlib.load(f).get('StartInterval', 3600) // 3600
    print(f'Scheduled updates: on: every {plural(every)}. Log: {log_path()}')
    if os.path.exists(plist_path(API_LABEL)):
        print(f'Extension API: on at {api_url()}')
    else:
        print('Extension API: off. Run `hotrepos schedule on` again to start it.')
