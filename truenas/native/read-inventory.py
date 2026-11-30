"""One read-only GT inventory pass, using the upstream native CLI and its RAM history."""
import argparse
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import time


read_passive_history = runpy.run_path(str(Path(__file__).with_name("passive_history.py")))["read_passive_history"]


def publish(directory, name, value):
    with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as f:
        tmp = Path(f.name)
        try:
            json.dump(value, f, allow_nan=False)
            f.flush()
            os.fchmod(f.fileno(), 0o644)
            os.replace(tmp, directory / name)
        finally:
            tmp.unlink(missing_ok=True)


def read_state(path, now, fields):
    try:
        with path.open() as f:
            value = json.load(f)
    except (OSError, ValueError):
        return None
    if not isinstance(value, dict) or type(value.get("time")) is not int or not 0 <= now - value["time"] <= 15:
        return None
    return {k: value[k] for k in fields.split() if k in value}


def calibration(path):
    try:
        value = json.loads(path.read_text())
    except (OSError, ValueError):
        return None
    if not isinstance(value, dict) or not isinstance(value.get("fans"), dict):
        return None
    result = {}
    for channel in ("fan1", "fan3"):
        rows = value["fans"].get(channel)
        if isinstance(rows, list) and 2 <= len(rows) <= 101 and all(
                isinstance(r, list) and len(r) == 2 and all(type(v) is int for v in r)
                and 0 <= r[0] <= 100 and 0 <= r[1] <= 30000
                and (i == 0 or r[0] > rows[i - 1][0]) for i, r in enumerate(rows)):
            result[channel] = rows
    return result


def nvme_topology(drive, controllers):
    """Describe the kernel PCI path and exported namespaces without opening the block device."""
    name = drive.get("id")
    if not isinstance(name, str) or not re.fullmatch(r"nvme[0-9]+", name):
        return {}
    try:
        controller = (controllers / name).resolve(strict=True)
        path = [segment for segment in (controller / "device").resolve(strict=True).parts
                if re.fullmatch(r"[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]", segment)]
        if not path or path[-1] != drive.get("pci") or (controller / "model").read_text().strip() != drive.get("model"):
            return {}
    except (OSError, RuntimeError, UnicodeError):
        return {}

    namespaces = []
    for child in controller.glob(name + "n*"):
        if not re.fullmatch(name + r"n[0-9]+", child.name):
            continue
        try:
            sectors = (child / "size").read_text().strip()
        except (OSError, UnicodeError):
            sectors = ""
        size = int(sectors) * 512 if re.fullmatch(r"[0-9]{1,17}", sectors) else None
        namespaces.append({"id": child.name, "size_bytes": size})
    return {"pci_path": path, "namespaces": sorted(namespaces, key=lambda ns: int(ns["id"].split("n")[-1]))}


def resolved_profile(doc):
    """Publish the CLI's resolved settings for the two GT fan channels, without source arguments."""
    if (not isinstance(doc, dict) or doc.get("schema") != 1 or doc.get("kind") != "ugreen-nas-fan-profile"
            or doc.get("model") != "DXP4800 GT" or not isinstance(doc.get("fan"), dict)):
        return {}
    fan = doc["fan"]
    mode = fan.get("mode")
    if mode not in ("bios", "custom", "quiet", "standard", "performance", "full"):
        return {}
    result = {"resolved_mode": mode}
    if mode == "bios":
        return result
    for channel, group in (("fan1", "cpu"), ("fan3", "case")):
        # ExportProfile expands a v2 channel override to a complete group. V1 has only role curves.
        prefix = "fan." + channel + "." if "fan." + channel + ".curve" in fan else group + "_"
        dest = "resolved_" + channel + "_"
        curve = fan.get(prefix + "curve")
        if isinstance(curve, str) and len(curve) <= 4096 and re.fullmatch(r"[0-9]{1,3}:[0-9]{1,3}(?:,[0-9]{1,3}:[0-9]{1,3})*", curve):
            result[dest + "curve"] = curve
        for field in ("deadband", "start_pct", "start_ms", "min_run", "up_step", "down_step", "allow_off"):
            value = fan.get(prefix + field)
            if isinstance(value, str) and re.fullmatch(r"[0-9]{1,5}", value):
                result[dest + field] = value
        spec = fan.get(prefix + "input")
        if isinstance(spec, str):
            kind = spec.partition(":")[0]
            if kind in ("auto", "cpu", "disk_avg", "disk_max", "nvme", "gpu", "hba", "nic", "script", "max"):
                result[dest + "input"] = kind
        policy = fan.get(prefix + "on_missing")
        if policy in ("fallback", "curve_low", "hold"):
            result[dest + "on_missing"] = policy
    return result


def read_pass(cli, directory, run=Path("/run"), controllers=Path("/sys/class/nvme")):
    def read(*args):
        return json.loads(subprocess.check_output([cli, "fan", *args], timeout=15))

    now = int(time.time())
    def optional(*args):
        try:
            return read(*args)
        except (OSError, subprocess.SubprocessError, ValueError):
            return None

    hw = optional("hardware") or {}
    info = optional("info") or {}
    hw = hw if isinstance(hw, dict) else {}
    info = info if isinstance(info, dict) else {}
    models = [record.get("model") for record in (hw, info) if record]
    if not models or any(model != "DXP4800 GT" for model in models):
        raise ValueError("missing or inconsistent GT identity")
    # The web process consumes only display fields. Exclude drive IDs, credentials and serials.
    allowed = {
        "bays": "bay present device model size_bytes hdd temp",
        "memory": "locator size_mb type speed_mt configured_mt manufacturer",
        "nvme": "id model size_bytes slot pci",
        "net": "name link speed_mbit max_mbit",
    }
    hardware = {}
    for group, fields in allowed.items():
        rows = hw.get(group)
        hardware[group] = None if not isinstance(rows, list) else [
            {k: row[k] for k in fields.split() if k in row} for row in rows if isinstance(row, dict)]
    for drive in hardware["nvme"] or []:
        drive.update(nvme_topology(drive, controllers))
    system = {k: info[k] for k in ("bios", "bios_date", "cpu", "threads", "kernel", "memory_kb", "uptime") if k in info}
    daemon = read_state(run / "ugreen-nas-control.json", now,
                        "time mode failsafe targets cpu_temp case_from case_temp stalled conflict unapplied "
                        "inputs_missing quiet_active job cap")
    if daemon is not None:
        # Report the missing source kinds. Source arguments can contain user-defined
        # script filenames and disk identifiers that are private to the daemon.
        missing = daemon.pop("inputs_missing", None)
        if isinstance(missing, list):
            kinds = (spec.partition(":")[0] for spec in missing if isinstance(spec, str))
            daemon["missing_sources"] = list(dict.fromkeys(kind for kind in kinds if kind in
                ("cpu", "disk_avg", "disk_max", "nvme", "gpu", "hba", "nic", "script", "max")))
    watchdog = read_state(run / "ugreen-nas-control.watchdog.json", now, "time state timeout interval last_pet")
    # Publish displayed keys only. Config files can contain user scripts or other private settings.
    profile = {}
    try:
        for raw in (run / "ugreen-native-settings" / "fan.cfg").read_text().splitlines():
            key, sep, value = raw.partition("=")
            if sep and key.strip() in {"mode", "cpu_curve", "case_curve", "min_pct", "cpu_crit", "disk_crit", "nvme_offset", "fan_control",
                                  "quiet_enabled", "quiet_from", "quiet_to", "quiet_days", "quiet_scope", "quiet_cap"}:
                profile[key.strip()] = value.strip().strip('"')[:256]
    except (OSError, UnicodeError):
        pass
    else:
        # Without a visible file the CLI would export built-in defaults. Avoid attributing
        # those values to a saved profile (including a daemon running in a private namespace).
        profile.update(resolved_profile(optional("profile", "export")))
    found = optional("conflicts")
    conflicts = None
    details = []
    if isinstance(found, list):
        conflicts = []
        for entry in found:
            if not isinstance(entry, dict) or not isinstance(entry.get("name"), str):
                continue
            name = entry["name"]
            conflicts.append(name)
            controls = entry.get("controls")
            details.append({"name": name, "kind": entry.get("kind") if entry.get("kind") in
                            ("plugin", "module", "hwmon", "daemon") else None,
                            "controls": [c for c in controls if c in ("fan", "led", "watchdog")]
                            if isinstance(controls, list) else []})
    publish(directory, "inventory.json", {"model": "DXP4800 GT", "sample_time": now, "hardware": hardware,
            "system": system, "daemon": daemon, "watchdog": watchdog, "profile": profile, "conflicts": conflicts, "conflict_details": details,
            "calibration": calibration(run / "ugreen-native-settings" / "fan_rpm.json")})

    passive = read_passive_history(directory)
    for span in ("1h", "24h"):
        history = optional("history", span)
        if isinstance(history, dict) and history.get("ok") is True and history.get("running") is False and span in passive:
            history = passive[span]
        publish(directory, "history-" + span + ".json", {"sample_time": int(time.time()), "data": history})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cli", type=Path)
    args = parser.parse_args()
    read_pass(str(args.cli.resolve(strict=True)), Path("/run/ugreen-nas-monitor"))
