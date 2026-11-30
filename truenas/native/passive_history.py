"""Per-boot GT fan history from the existing read-only IT5571 snapshot."""
from contextlib import closing
import json
import sqlite3
import time


CHANNELS = ("fan1", "fan3")
WINDOWS = {"1h": (3600, 10), "24h": (86400, 60)}


def integer(value, minimum, maximum):
    return value if type(value) is int and minimum <= value <= maximum else None


def observation(directory, now):
    with (directory / "tach.json").open("rb") as f:
        raw = f.read(4097)
    if len(raw) > 4096:
        return None
    sample = json.loads(raw)
    if not isinstance(sample, dict) or sample.get("model") != "DXP4800 GT":
        return None
    at = integer(sample.get("sample_time"), max(0, now - 15), now)
    rpm = sample.get("rpm")
    if at is None or not isinstance(rpm, dict):
        return None
    speeds = [integer(rpm.get(ch), 0, 30000) for ch in CHANNELS]
    if None in speeds:
        return None
    flags = sample.get("control")
    duty = [None, None]
    if isinstance(flags, dict):
        auto = flags.get("firmware_curve")
        pct = flags.get("duty_percent")
        if isinstance(auto, dict) and isinstance(pct, dict):
            duty = [integer(pct.get(ch), 0, 100) if auto.get(ch) is False else None for ch in CHANNELS]
    return at // 10, at, *speeds, integer(sample.get("chip_cpu_celsius"), 1, 125), *duty


def chart(connection, now, span):
    seconds, step = WINDOWS[span]
    # Only observed duty is meaningful. A minute containing any firmware-controlled
    # or unreadable output has no percentage for that channel.
    rows = connection.execute("""
        SELECT max(at), cast(round(avg(cpu_rpm)) as integer),
               cast(round(avg(case_rpm)) as integer), round(avg(cpu_temp), 1),
               CASE WHEN count(cpu_pct) = count(*) THEN cast(round(avg(cpu_pct)) as integer) END,
               CASE WHEN count(case_pct) = count(*) THEN cast(round(avg(case_pct)) as integer) END
          FROM observations WHERE at BETWEEN ? AND ?
         GROUP BY at / ? ORDER BY max(at)
    """, (now - seconds, now, step)).fetchall()
    base = {"ok": True, "running": False, "source": "passive", "range": span, "step": step, "now": now}
    if not rows:
        return {**base, "since": now, "t": []}
    stamps, cpu_rpm, case_rpm, cpu_temp, cpu_pct, case_pct = map(list, zip(*rows))
    size = len(stamps)
    unknown = [None] * size
    series = [
        {"id": ch, "rpm": rpm, "pct": pct, "temp": unknown, "drv": [-1] * size, "mods": [0] * size}
        for ch, rpm, pct in zip(CHANNELS, (cpu_rpm, case_rpm), (cpu_pct, case_pct))
    ]
    # For passive data, since is the first displayed observation (minute-average
    # timestamps use the last observation of the minute), not daemon start time.
    return {**base, "since": stamps[0], "t": stamps, "cpu": cpu_temp, "case": unknown,
            "drivers": [], "fans": [{"id": "fan1", "role": "cpu"}, {"id": "fan3", "role": "case"}],
            "series": series}


def read_observation(directory, now):
    try:
        return observation(directory, now)
    except (OSError, ValueError, RecursionError):
        return None


def read_passive_history(directory, now=None):
    """Return observed history while either the optional source or its RAM store exists."""
    path = directory / "passive-history.sqlite3"
    if not path.exists() and read_observation(directory, int(time.time()) if now is None else now) is None:
        return {}
    try:
        with closing(sqlite3.connect(path, timeout=1)) as connection:
            with connection:
                connection.execute("BEGIN IMMEDIATE")
                # Sample wall time while holding the write lock. Concurrent publisher
                # calls cannot discard a newer row using an earlier call's clock.
                if now is None:
                    now = int(time.time())
                connection.execute("""
                    CREATE TABLE IF NOT EXISTS observations (
                        bucket INTEGER PRIMARY KEY, at INTEGER, cpu_rpm INTEGER, case_rpm INTEGER,
                        cpu_temp INTEGER, cpu_pct INTEGER, case_pct INTEGER
                    )
                """)
                # Remove future rows if the host clock stepped backward. An old
                # timeline should not reappear later as if newly observed.
                connection.execute("DELETE FROM observations WHERE at < ? OR at > ?", (now - 86400, now))
                point = read_observation(directory, now)
                if point is not None:
                    connection.execute("""
                        INSERT INTO observations VALUES (?, ?, ?, ?, ?, ?, ?)
                        ON CONFLICT(bucket) DO UPDATE SET at=excluded.at, cpu_rpm=excluded.cpu_rpm,
                            case_rpm=excluded.case_rpm, cpu_temp=excluded.cpu_temp,
                            cpu_pct=excluded.cpu_pct, case_pct=excluded.case_pct
                        WHERE excluded.at > observations.at
                    """, point)
                return {span: chart(connection, now, span) for span in WINDOWS}
    except (OSError, sqlite3.Error):
        # A failed optional RAM store must not prevent the main inventory or
        # the upstream control daemon's own history from publishing.
        return {}
