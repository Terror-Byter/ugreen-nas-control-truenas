#!/usr/bin/python3
"""Exercise the control unit with a fake executable; never access hardware."""
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import time


def wait_for(predicate, label):
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.1)
    raise AssertionError(label)


def main():
    if os.geteuid() != 0:
        raise SystemExit("root required for the isolated systemd fixture")
    if Path("/run/ugreen-nas-control.bios").exists():
        raise RuntimeError("fixture requires no existing fan baseline")
    command = runpy.run_path(str(Path(__file__).with_name("control-service.py")))["command"]
    unit = "ugreen-control-fixture.service"
    # Never replace a pre-existing unit.
    loaded = subprocess.check_output(["systemctl", "show", "-p", "LoadState", "--value", unit], text=True).strip()
    if loaded != "not-found":
        raise RuntimeError("fixture unit already exists")
    if len(sys.argv) != 2:
        raise SystemExit("usage: test-control-service.py ROOT_OWNED_EXECUTABLE_WORKSPACE")
    with tempfile.TemporaryDirectory(prefix="ugreen-control-fixture.", dir=sys.argv[1]) as tmp, tempfile.TemporaryDirectory(prefix="ugreen-control-events.", dir="/run") as runtime:
        root = Path(tmp)
        release, settings = root / "release", root / "settings"
        release.mkdir(mode=0o700); settings.mkdir(mode=0o700)
        config = settings / "fan.cfg"
        config.write_text("initial"); config.chmod(0o600)
        events = Path(runtime) / "events.json"
        restored = Path(runtime) / "restored"
        binary = release / "ugreen-nas"
        binary.write_text(f'''#!/usr/bin/python3
import json,sys,time
from pathlib import Path
if sys.argv[1:] == ["fan", "restore"]:
    with open({str(restored)!r}, "a") as f: f.write("restore\\n")
    raise SystemExit(0)
assert sys.argv[1:] == ["fan", "daemon"]
p=Path("/run/ugreen-native-settings/fan.cfg")
while True:
    value=p.read_text()
    try:
        p.write_text("unexpected")
        readonly=False
    except OSError: readonly=True
    Path({str(events)!r}).write_text(json.dumps({{"config":value,"readonly":readonly}}))
    time.sleep(0.1)
''')
        binary.chmod(0o500)
        args = command(release, settings, hashlib.sha256(binary.read_bytes()).hexdigest())
        args[1] = "--unit=" + unit
        # Exercise the same lifecycle while denying all physical devices.
        args[args.index("DeviceAllow=/dev/port rw")] = "DeviceAllow="
        args[args.index("CapabilityBoundingSet=CAP_SYS_RAWIO")] = "CapabilityBoundingSet="
        def observed(expected):
            try:
                return json.loads(events.read_text()) == {"config":expected,"readonly":True}
            except (OSError, ValueError):
                return False
        try:
            subprocess.run(args, check=True, timeout=30)
            wait_for(lambda: observed("initial"), "initial settings and read-only mount")
            replacement = settings / "next"
            replacement.write_text("replaced"); replacement.chmod(0o600)
            replacement.replace(config)
            wait_for(lambda: observed("replaced"), "atomic config reload")
            subprocess.run(["systemctl", "stop", unit], check=True, timeout=30)
            assert restored.read_text().splitlines() == ["restore"]
            events.unlink()
            subprocess.run(args, check=True, timeout=30)
            wait_for(lambda: observed("replaced"), "second start")
            subprocess.run(["systemctl", "kill", "--kill-whom=main", "--signal=KILL", unit], check=True, timeout=10)
            wait_for(lambda: restored.read_text().splitlines() == ["restore", "restore"], "restore hook after SIGKILL")
            state = subprocess.check_output(["systemctl", "show", unit, "-p", "NRestarts", "--value"], text=True).strip()
            assert state == "0", state
            print("PASS read-only settings, atomic reload, normal stop, SIGKILL restore hook, no crash restart; no hardware accessed")
        finally:
            subprocess.run(["systemctl", "stop", unit], check=False, timeout=30)
            subprocess.run(["systemctl", "reset-failed", unit], check=False, timeout=10)


if __name__ == "__main__":
    main()
