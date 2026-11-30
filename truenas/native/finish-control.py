#!/usr/bin/python3
"""Restore through the pinned CLI, then record which baseline was restored."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys


def restore(binary, digest, runtime=Path("/run")):
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError("restore binary digest mismatch")
    subprocess.run([str(binary), "fan", "restore"], check=True, timeout=15)
    baseline = runtime / "ugreen-nas-control.bios"
    if baseline.exists():
        # The service has exited and its verified firmware restore succeeded.
        # A forced exit could not remove its own published telemetry.
        (runtime / "ugreen-nas-control.json").unlink(missing_ok=True)
        receipt = runtime / "ugreen-native-restored"
        fd = os.open(receipt, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w") as file:
            file.write(hashlib.sha256(baseline.read_bytes()).hexdigest())


if __name__ == "__main__":
    restore(Path(sys.argv[1]), sys.argv[2])
