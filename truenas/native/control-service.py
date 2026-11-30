#!/usr/bin/python3
"""Plan or start a bounded native fan service from protected, verified files.

The default is a JSON plan, with no hardware access or system changes. --start
is explicit; it is not used by the read-only dashboard or inventory publisher.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess


UNIT = "ugreen-native-control"


def protected(path, directory=False, executable=False):
    """Reject symlinks and paths writable by identities other than root."""
    path = Path(path)
    if not path.is_absolute() or str(path) != os.path.normpath(str(path)):
        raise ValueError("an absolute normalized path is required")
    # systemd property and command parsers interpret whitespace, %, : and quotes.
    if not re.fullmatch(r"/[A-Za-z0-9_./-]+", str(path)):
        raise ValueError("path contains unsupported systemd characters")
    for item in (path, *path.parents):
        info = item.lstat()
        if stat.S_ISLNK(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError(f"root ownership and no group/other writes required: {item}")
    info = path.stat()
    if directory:
        if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077:
            raise ValueError("release and settings directories must be private to root")
    elif not stat.S_ISREG(info.st_mode):
        raise ValueError("regular file required")
    if executable and not info.st_mode & stat.S_IXUSR:
        raise ValueError("binary is not executable")
    return path


def command(release, settings, digest, service="fan"):
    if service not in ("fan", "mqtt", "led", "button"):
        raise ValueError("unknown native service")
    release = protected(release, directory=True)
    settings = protected(settings, directory=True)
    for entry in settings.rglob("*"):
        protected(entry, directory=entry.is_dir())
    binary = protected(release / "ugreen-nas", executable=True)
    config = protected(settings / "fan.cfg")
    if config.stat().st_mode & 0o077:
        raise ValueError("fan.cfg must be private to root (may contain MQTT credentials)")
    if not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ValueError("a lowercase SHA-256 digest is required")
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError("native executable digest mismatch")
    # The daemon independently parses fan_control on every tick. Missing opt-in
    # selects firmware mode; the supervisor deliberately does not invent curves.
    properties = [
        f"WorkingDirectory={release}",
        "Type=exec", "Restart=no", "TimeoutStopSec=20s", "KillMode=control-group",
        "NoNewPrivileges=yes", "ProtectSystem=strict", "ProtectHome=yes",
        "PrivateNetwork=yes", "CapabilityBoundingSet=CAP_SYS_RAWIO",
        "DevicePolicy=closed", "DeviceAllow=/dev/port rw",
        "ReadWritePaths=/run", "UMask=0077",
        f"BindReadOnlyPaths={settings}:/run/ugreen-native-settings",
        f"ExecStopPost=/usr/bin/python3 -I -B {Path(__file__).with_name('finish-control.py')} {binary} {digest}",
        "StandardOutput=journal", "StandardError=journal",
    ]
    if service == "mqtt":
        properties = [p for p in properties if not p.startswith(("ExecStopPost=", "PrivateNetwork=", "CapabilityBoundingSet=", "DeviceAllow="))]
        properties += ["PrivateDevices=yes", "CapabilityBoundingSet="]
    if service in ("led", "button"):
        properties = [p for p in properties if not p.startswith(("ExecStopPost=", "PrivateNetwork=", "CapabilityBoundingSet=", "DeviceAllow="))]
        if service == "button":
            properties += ["DeviceAllow=/dev/mem r", "CapabilityBoundingSet=CAP_SYS_RAWIO"]
        else:
            devices = list(Path("/sys/devices/platform/AMDI0010:00").glob("i2c-*"))
            if len(devices) != 1 or not re.fullmatch(r"i2c-[0-9]+", devices[0].name):
                raise ValueError("expected one GT native I2C adapter")
            properties += [f"DeviceAllow=/dev/{devices[0].name} rw", "CapabilityBoundingSet=CAP_NET_RAW"]
            protected(settings / "leds.cfg")
    unit = UNIT if service == "fan" else "ugreen-native-" + service
    args = ["/usr/bin/systemd-run", f"--unit={unit}"]
    for value in properties:
        args.extend(["--property", value])
    if service == "led":
        args += ["/usr/bin/python3", "-I", "-B", str(Path(__file__).with_name("led-service.py")), str(binary), digest]
    elif service == "button":
        args += [str(binary), "panel", "power-action"]
    else:
        args += [str(binary), "fan", "daemon" if service == "fan" else "publish"]
    args.insert(2, "--description=" + unit_description(args))
    return args


def unit_description(args):
    plan = [arg for arg in args if not arg.startswith("--description=")]
    return "UGREEN native service " + hashlib.sha256(json.dumps(plan, separators=(",", ":")).encode()).hexdigest()


def start(args, *, boot_recovery=False):
    description = unit_description(args)
    if [arg for arg in args if arg.startswith("--description=")] != ["--description=" + description]:
        raise ValueError("service plan changed after validation")
    units = [arg.split("=", 1)[1] for arg in args if arg.startswith("--unit=")]
    if len(units) != 1:
        raise ValueError("one managed service unit required")
    unit = units[0] if units[0].endswith(".service") else units[0] + ".service"
    properties = ("LoadState", "ActiveState", "Transient", "Description", "FragmentPath", "RuntimeMaxUSec", "ExecStart", "WorkingDirectory", "BindReadOnlyPaths", "Type", "Result", "ExecMainCode", "ExecMainStatus")
    query = ["systemctl", "show", unit]
    for name in properties:
        query += ["-p", name]
    output = subprocess.check_output(query, text=True, timeout=10)
    state = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
    if state.get("LoadState") == "not-found" and not boot_recovery:
        subprocess.run(args, check=True, timeout=30)
        return
    # Reuse only the exact verified transient unit. Failed units are not normally
    # eligible; POSTINIT can recover a single observed SIGKILL after safe handback.
    executable = next(i for i, arg in enumerate(args[1:], 1) if arg.startswith("/"))
    expected_command = " ".join(args[executable:])
    planned = dict(arg.split("=", 1) for arg in args if arg.startswith(("WorkingDirectory=", "BindReadOnlyPaths=")))
    bound = planned["BindReadOnlyPaths"]
    if (state.get("LoadState") != "loaded" or state.get("ActiveState") != ("failed" if boot_recovery else "inactive")
            or state.get("Transient") != "yes" or state.get("Description") != description
            or state.get("FragmentPath") != "/run/systemd/transient/" + unit
            or state.get("RuntimeMaxUSec") != "infinity" or state.get("Type") != "exec"
            or state.get("WorkingDirectory") != planned["WorkingDirectory"]
            or state.get("BindReadOnlyPaths") not in (bound, bound + ":rbind")
            or re.findall(r"argv\[\]=(.*?) ;", state.get("ExecStart", "")) != [expected_command]):
        raise ValueError("existing service unit differs from the verified inactive plan; inspect it before starting")
    if boot_recovery:
        if unit != UNIT + ".service" or (state.get("Result"), state.get("ExecMainCode"),
                                         state.get("ExecMainStatus")) != ("signal", "2", "9"):
            raise ValueError("boot retry is only for the managed fan service after SIGKILL")
        subprocess.run(["systemctl", "reset-failed", unit], check=True, timeout=10)
        # systemd may collect an inactive transient unit after reset. Validate
        # ownership again before a start, or recreate the same verified plan.
        return start(args)
    subprocess.run(["systemctl", "start", unit], check=True, timeout=30)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release")
    parser.add_argument("settings")
    parser.add_argument("sha256")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--start", action="store_true")
    mode.add_argument("--recover-boot-kill", action="store_true")
    parser.add_argument("--service", choices=("fan", "mqtt", "led", "button"), default="fan")
    options = parser.parse_args()
    args = command(options.release, options.settings, options.sha256, options.service)
    if not (options.start or options.recover_boot_kill):
        print(json.dumps(args, indent=2))
        return
    if os.geteuid() != 0:
        raise ValueError("root is required")
    if Path("/sys/class/dmi/id/product_name").read_text().strip() != "DXP4800 GT":
        raise ValueError("only the DXP4800 GT is validated")
    if subprocess.check_output(["findmnt", "-n", "-o", "FSTYPE", "-T", "/run"], text=True).strip() != "tmpfs":
        raise ValueError("runtime storage must be RAM-backed")
    runtime = Path("/run")
    if options.recover_boot_kill:
        if options.service != "fan":
            raise ValueError("boot recovery is fan-only")
        # /run resets on boot. No restart loop, even if POSTINIT is invoked
        # again after a middleware restart. A failed recovery is fail-closed.
        with (runtime / "ugreen-native-fan-boot-retry").open("x"):
            pass
        jobs = subprocess.check_output(["systemctl", "list-jobs", "--no-legend", "--no-pager"], text=True, timeout=5)
        if re.search(r"\b(?:shutdown|reboot|poweroff|halt|kexec)\.target\s+start\b", jobs):
            raise ValueError("host is shutting down; do not recover fan service")
    for name in ("ugreen-nas-control.json", "ugreen-nas-control.pid"):
        if options.service == "fan" and (runtime / name).exists():
            raise ValueError("existing control state requires inspection before starting: " + name)
    baseline = runtime / "ugreen-nas-control.bios"
    if options.recover_boot_kill and not baseline.exists():
        raise ValueError("boot recovery requires a verified firmware handback")
    if options.service == "fan" and baseline.exists():
        receipt = runtime / "ugreen-native-restored"
        if not receipt.exists() or receipt.read_text() != hashlib.sha256(baseline.read_bytes()).hexdigest():
            raise ValueError("existing baseline has no successful managed restore; inspect before starting")
        receipt.unlink()
    start(args, boot_recovery=options.recover_boot_kill)


if __name__ == "__main__":
    main()
