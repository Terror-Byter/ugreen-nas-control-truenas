#!/usr/bin/python3
"""Supervise upstream LED modes, effects and minute schedule ticks in one cgroup."""
import hashlib
from pathlib import Path
import signal
import os
import subprocess
import sys
import threading
import time


CONFIG_POLL_SECONDS = 1
SCHEDULE_TICK_SECONDS = 60


def config_values(data):
    result = {}
    for line in data.decode().splitlines():
        key, sep, value = line.partition('=')
        if sep:
            result[key.strip()] = value.strip().strip('"')
    return result


def reconcile(call, config):
    # All helper-spawned workers remain children of the systemd service cgroup.
    call('fx', 'stop')
    call('daemon', 'stop')
    call('apply')
    if config.get('mode') == 'status':
        call('daemon', 'start')
    if config.get('fx_name'):
        call('fx', 'start')
    call('schedule', '--force')


class StopRequested(Exception):
    pass


def host_shutting_down():
    # systemd is still serving queries during ordinary unit stop. If it is
    # already gone, avoid unnecessary writes to the panel on the way out.
    try:
        jobs = subprocess.check_output(['systemctl','list-jobs','--no-legend','--no-pager'],
                                       text=True, timeout=3)
    except (OSError, subprocess.SubprocessError):
        return True
    targets = {'shutdown.target','reboot.target','poweroff.target','halt.target','kexec.target'}
    return any(len(parts := line.split()) >= 3 and parts[1] in targets and parts[2] == 'start'
               for line in jobs.splitlines())


def run(binary, digest):
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError('LED executable digest mismatch')
    stopped = threading.Event()
    worker_env = {**os.environ, 'UGREEN_LED_SUPERVISED_EXIT': '1'}
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stopped.set())
    def call(*args, cleanup=False):
        if stopped.is_set() and not cleanup:
            raise StopRequested()
        try:
            subprocess.run([str(binary), 'led-ctl', *args], check=True, timeout=20, env=worker_env)
        except subprocess.CalledProcessError as error:
            # systemd sends SIGTERM to the whole cgroup, including an in-flight helper.
            # Do not restart workers or report a failed service after an intentional stop.
            if not cleanup and stopped.is_set() and error.returncode in (-signal.SIGTERM, -signal.SIGINT):
                raise StopRequested() from None
            raise
    previous = None
    next_schedule = 0.0
    try:
        while not stopped.is_set():
            data = Path('/run/ugreen-native-settings/leds.cfg').read_bytes()
            if data != previous:
                reconcile(call, config_values(data))
                previous = data
                next_schedule = time.monotonic() + SCHEDULE_TICK_SECONDS
            elif time.monotonic() >= next_schedule:
                call('schedule')
                next_schedule = time.monotonic() + SCHEDULE_TICK_SECONDS
            stopped.wait(CONFIG_POLL_SECONDS)
    except StopRequested:
        pass
    finally:
        # The service cgroup terminates all workers on host shutdown. Leave
        # the last panel values alone instead of reapplying manual colors.
        # A separate hook still honors an expressly enabled shutdown effect.
        if not (stopped.is_set() and host_shutting_down()):
            try:
                call('fx', 'stop', cleanup=True)
            finally:
                call('daemon', 'stop', cleanup=True)


def identify(binary, digest, bay):
    if bay not in ('disk1','disk2','disk3','disk4'):
        raise ValueError('invalid bay')
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError('LED executable digest mismatch')
    stopped=threading.Event()
    for sig in (signal.SIGTERM,signal.SIGINT):
        signal.signal(sig,lambda *_:stopped.set())
    try:
        subprocess.run([str(binary),'led-ctl','identify',bay,'15'],check=True,timeout=10)
        stopped.wait(15)
    except subprocess.CalledProcessError as error:
        if not (stopped.is_set() and error.returncode in (-signal.SIGTERM,-signal.SIGINT)): raise
    finally:
        subprocess.run([str(binary),'led-ctl','identify-stop',bay],check=True,timeout=10)


def shutdown_test(binary, digest):
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError('LED executable digest mismatch')
    stopped=threading.Event()
    for sig in (signal.SIGTERM,signal.SIGINT):
        signal.signal(sig,lambda *_:stopped.set())
    try:
        subprocess.run([str(binary),'led-ctl','shutdown','--test'],check=True,timeout=10)
        stopped.wait(7)
    except subprocess.CalledProcessError as error:
        if not (stopped.is_set() and error.returncode in (-signal.SIGTERM,-signal.SIGINT)): raise
    finally:
        subprocess.run([str(binary),'led-ctl','power-restore'],check=True,timeout=10)


if __name__ == '__main__':
    if len(sys.argv)==5 and sys.argv[3]=='--identify':
        identify(Path(sys.argv[1]),sys.argv[2],sys.argv[4])
    elif len(sys.argv)==4 and sys.argv[3]=='--shutdown-test':
        shutdown_test(Path(sys.argv[1]),sys.argv[2])
    elif len(sys.argv)==3:
        run(Path(sys.argv[1]),sys.argv[2])
    else:
        raise ValueError('invalid LED supervisor arguments')
