#!/usr/bin/python3
"""Bounded native adapter for the upstream fan calibration command."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time
import uuid

support = runpy.run_path(str(Path(__file__).with_name('control-service.py')))
UNIT = 'ugreen-native-calibration.service'
RUNTIME = Path('/run/ugreen-native-calibration')
PROGRESS = Path('/run/ugreen-nas-control.calibrate.json')
PAUSE = Path('/run/ugreen-nas-control.calibrate.pause')


def active():
    state = subprocess.check_output(['systemctl', 'show', UNIT, '-p', 'ActiveState', '--value'], text=True, timeout=5).strip()
    return state in ('active', 'activating', 'deactivating', 'reloading')


def status():
    running = active()
    result = {'running': running, 'state': 'running' if running else 'idle'}
    try:
        p = json.loads(PROGRESS.read_text())
        if p.get('state') in ('running', 'done', 'aborted') and isinstance(p.get('time'), int):
            result.update({k: p[k] for k in ('state', 'fan', 'pct', 'step', 'steps', 'reason', 'time') if k in p})
            if p['state'] == 'running' and (not running or not 0 <= time.time() - p['time'] < 45):
                result.update(state='interrupted', reason='progress_stale')
    except (OSError, ValueError, TypeError):
        pass
    return result


def command(release, settings, digest):
    # Reuse protected-path and executable verification, not the daemon launcher.
    support['command'](release, settings, digest)
    binary = Path(release) / 'ugreen-nas'
    props = [f'WorkingDirectory={release}', 'Type=exec', 'Restart=no', 'RuntimeMaxSec=10min',
             'TimeoutStopSec=25s', 'KillMode=control-group', 'BindsTo=ugreen-native-control.service',
             'After=ugreen-native-control.service', 'NoNewPrivileges=yes', 'ProtectSystem=strict',
             'ProtectHome=yes', 'PrivateNetwork=yes', 'CapabilityBoundingSet=CAP_SYS_RAWIO',
             'DevicePolicy=closed', 'DeviceAllow=/dev/port rw', 'UMask=0077',
             f'ReadWritePaths=/run {settings}', f'BindPaths={RUNTIME}:/run/ugreen-native-settings',
             f'BindReadOnlyPaths={settings}/fan.cfg:/run/ugreen-native-settings/fan.cfg',
             f'ExecStopPost=/usr/bin/python3 -I -B {Path(__file__).resolve()} --finish {settings} {binary} {digest}',
             'StandardOutput=journal', 'StandardError=journal']
    args = ['/usr/bin/systemd-run', '--collect', '--unit=' + UNIT]
    for prop in props:
        args += ['--property', prop]
    args += [str(binary), 'fan', 'calibrate']
    args.insert(2, '--description=' + support['unit_description'](args))
    return args


def start(release, settings, digest):
    args = command(release, settings, digest)
    if active():
        raise ValueError('calibration is already running')
    if subprocess.run(['systemctl', 'is-active', '--quiet', 'ugreen-native-control.service']).returncode:
        raise ValueError('start the opted-in fan service before calibration')
    RUNTIME.mkdir(mode=0o700, exist_ok=True)
    support['protected'](RUNTIME, directory=True)
    config_target = RUNTIME / 'fan.cfg'
    if config_target.exists():
        support['protected'](config_target)
    else:
        config_target.touch(mode=0o600)
    for path in (RUNTIME / 'fan_rpm.json', PROGRESS):
        if path.exists():
            support['protected'](path)
            path.unlink()
    # The CLI independently checks fan_control, daemon freshness, model and locks.
    subprocess.run(args, check=True, capture_output=True, timeout=15)
    return status()


def cancel(release, settings, digest):
    args = command(release, settings, digest)
    if active():
        description = subprocess.check_output(['systemctl', 'show', UNIT, '-p', 'Description', '--value'], text=True, timeout=5).strip()
        if description != support['unit_description'](args):
            raise ValueError('calibration unit does not match this release')
        subprocess.run(['systemctl', 'stop', UNIT], check=True, capture_output=True, timeout=30)
    return status()


def validate_table(value):
    if not isinstance(value, dict) or type(value.get('time')) is not int or not isinstance(value.get('fans'), dict) or not value['fans']:
        raise ValueError('invalid calibration table')
    for channel, rows in value['fans'].items():
        if channel not in ('fan1', 'fan3') or not isinstance(rows, list) or not 2 <= len(rows) <= 101:
            raise ValueError('invalid calibration channel')
        previous = -1
        for row in rows:
            if (not isinstance(row, list) or len(row) != 2 or any(type(n) is not int for n in row)
                    or not previous < row[0] <= 100 or not 0 <= row[1] <= 30000):
                raise ValueError('invalid calibration sample')
            previous = row[0]
    return value


def finish(settings, binary, digest):
    # On timeout/SIGKILL the heartbeat is gone. Removing it lets the still-running
    # daemon resume immediately. BindsTo/After stops us before daemon restoration.
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError('calibration restore executable digest mismatch')
    config = dict(line.split('=', 1) for line in (settings / 'fan.cfg').read_text().splitlines() if '=' in line)
    bios = config.get('mode', 'bios').strip().strip('"') == 'bios'
    daemon = subprocess.run(['systemctl', 'is-active', '--quiet', 'ugreen-native-control.service']).returncode == 0
    if bios or not daemon:
        subprocess.run([str(binary), 'fan', 'restore'], check=True, timeout=15)
    PAUSE.unlink(missing_ok=True)
    if os.environ.get('SERVICE_RESULT') != 'success':
        return
    progress = json.loads(PROGRESS.read_text())
    if progress.get('state') != 'done':
        raise ValueError('calibration did not finish')
    table = validate_table(json.loads((RUNTIME / 'fan_rpm.json').read_text()))
    settings = support['protected'](settings, directory=True)
    fd = os.open(settings / '.settings.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        path = settings / 'fan_rpm.json'
        if path.exists():
            support['protected'](path)
            backup = settings / ('fan_rpm.json.backup-' + uuid.uuid4().hex)
            backup.write_bytes(path.read_bytes()); backup.chmod(0o600)
        temp = settings / ('calibration-' + uuid.uuid4().hex)
        try:
            fd = os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            with os.fdopen(fd, 'w') as stream:
                json.dump(table, stream); stream.flush(); os.fsync(stream.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


if __name__ == '__main__':
    if len(sys.argv) != 5 or sys.argv[1] != '--finish':
        raise ValueError('only the fixed finish hook is executable')
    try:
        finish(Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
    except Exception:
        PROGRESS.write_text(json.dumps({'state': 'aborted', 'reason': 'finish_failed', 'time': int(time.time())}))
        raise
