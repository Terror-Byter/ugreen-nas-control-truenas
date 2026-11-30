"""Publish existing TrueNAS reporting samples for attached SATA devices."""
import json
import os
import re
import subprocess
import tempfile
import time
from pathlib import Path

BLOCK = Path("/sys/class/block")
OUTPUT = Path("/run/ugreen-nas-monitor/disks.json")
REPORT_LOOKBACK_SECONDS = 1800
MAX_SAMPLE_AGE_SECONDS = 600


def sata_devices():
    devices = {}
    for path in BLOCK.glob("sd*"):
        if not re.fullmatch(r"sd[a-z]+", path.name):
            continue
        try:
            if not any(re.fullmatch(r"ata[0-9]+", part) for part in path.resolve().parts):
                continue
            devices[path.name] = int((path / "diskseq").read_text())
        except (OSError, ValueError):
            # A logical device can disappear after sysfs enumeration.
            continue
    return devices


def latest(graph, now):
    if not isinstance(graph, dict):
        return None
    legend, rows = graph.get("legend"), graph.get("data")
    if not isinstance(legend, list) or not isinstance(rows, list) or "time" not in legend or "temperature_value" not in legend:
        return None
    ti, vi = legend.index("time"), legend.index("temperature_value")
    newest = None
    for row in rows:
        if not isinstance(row, list) or len(row) <= max(ti, vi):
            continue
        at, value = row[ti], row[vi]
        if type(at) is not int or at > now:
            continue
        # TrueNAS may fill an incomplete report bucket with a zero.
        # Search older buckets, but never represent an expired reading as live.
        if now - at > MAX_SAMPLE_AGE_SECONDS or type(value) not in (int, float) or not 0 < value <= 125:
            continue
        if newest is None or at >= newest["observed"]:
            newest = {"observed": at, "celsius": round(value)}
    return newest


def latest_per_device(graphs, before, after, now):
    readings = {}
    for graph in graphs if isinstance(graphs, list) else []:
        identifier = graph.get("identifier") if isinstance(graph, dict) else None
        if not isinstance(identifier, str):
            continue
        name = identifier.split(" | ", 1)[0]
        if name not in before or before[name] != after.get(name):
            continue
        reading = latest(graph, now)
        if reading and (name not in readings or reading["observed"] >= readings[name]["observed"]):
            readings[name] = {"diskseq": before[name], **reading}
    return readings


def collect():
    before = sata_devices()
    now = int(time.time())
    rows = []
    if before:
        query = json.dumps({"start": now - REPORT_LOOKBACK_SECONDS, "end": now})
        graphs = json.loads(subprocess.check_output(
            ["midclt", "call", "reporting.netdata_graph", "disktemp", query], timeout=15))
        after = sata_devices()
        for name, reading in latest_per_device(graphs, before, after, now).items():
            rows.append({"device": name, **reading})
    fd, tmp = tempfile.mkstemp(dir=OUTPUT.parent)
    try:
        with os.fdopen(fd, "w") as f:
            json.dump(rows, f)
            os.fchmod(f.fileno(), 0o644)
        os.replace(tmp, OUTPUT)
    finally:
        Path(tmp).unlink(missing_ok=True)


if __name__ == "__main__":
    collect()
