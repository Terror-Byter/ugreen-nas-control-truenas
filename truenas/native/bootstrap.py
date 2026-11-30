#!/usr/bin/python3
"""Start the verified administration service and explicitly enabled native services."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import time



def verify_boot_fan(directory, release, settings, digest):
    unit = "ugreen-native-control.service"
    fields = ("ActiveState", "Result", "ExecMainCode", "ExecMainStatus")
    args = ["systemctl", "show", unit, *[f"--property={key}" for key in fields]]
    def state():
        output = subprocess.check_output(args, text=True, timeout=5)
        values = dict(line.split("=", 1) for line in output.splitlines() if "=" in line)
        return tuple(values.get(key) for key in fields)

    # Type=exec only tells us that exec succeeded, not that cooling survived
    # its first tick. Bound checks so TrueNAS boot is never held indefinitely.
    time.sleep(1)
    current = state()
    for _ in range(15):
        if current[0] != "deactivating":
            break
        time.sleep(0.2)
        current = state()
    if current == ("failed", "signal", "2", "9"):
        print("Boot fan service received SIGKILL; checking safe one-time recovery", flush=True)
        subprocess.run(["/usr/bin/python3", "-I", "-B", str(directory / "control-service.py"),
                        str(release), str(settings), digest, "--recover-boot-kill"], check=True, timeout=35)
        time.sleep(1)
        current = state()
    if current[0] != "active":
        raise RuntimeError("fan service did not remain active during boot")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release", type=Path)
    parser.add_argument("settings", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("--start-services", nargs="*", choices=("fan", "mqtt", "led", "button"), default=None,
                        help="release activation: start only these previously active services; boot defaults remain unchanged")
    args = parser.parse_args()
    directory = Path(__file__).resolve().parent
    manifest = json.loads((directory / "manifest.json").read_text())
    for name in ("bootstrap.py", "admin.py", "settings.py", "control-service.py", "calibration-service.py", "finish-control.py", "led-service.py", "led-settings.py", "native-status.py", "disk-temperatures.py", "host-integration.py", "shutdown-led.py", "ugreen_alerts.py"):
        path = directory / name
        if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != manifest[name]:
            raise ValueError("administrative release digest mismatch")
    module = runpy.run_path(str(directory / "admin.py"))
    module["support"]["protected"](directory, directory=True)
    module["support"]["command"](args.release, args.settings, args.sha256)
    api = args.settings.parent / "api"
    api.mkdir(mode=0o750, exist_ok=True)
    os.chown(api, 0, 33); api.chmod(0o750)
    state = subprocess.run(["systemctl", "is-active", "--quiet", "ugreen-native-admin.service"], check=False)
    if state.returncode:
        subprocess.run(["systemd-run", "--unit=ugreen-native-admin", "--collect",
                        "-p", "Type=exec", "-p", "Restart=on-failure", "-p", "RestartSec=3s",
                        "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes",
                        "-p", "PrivateNetwork=yes", "-p", "NoNewPrivileges=yes", "-p", "UMask=0077",
                        "-p", f"ReadWritePaths=/run {args.settings} {api}",
                        "/usr/bin/python3", "-I", "-B", str(directory / "admin.py"),
                        str(args.release), str(args.settings), args.sha256], check=True, timeout=30)
    status_dir = Path("/run/ugreen-native-status")
    status_dir.mkdir(mode=0o755, exist_ok=True)
    if subprocess.run(["systemctl", "is-active", "--quiet", "ugreen-native-status.service"], check=False).returncode:
        subprocess.run(["systemd-run", "--unit=ugreen-native-status", "--collect",
                        "-p", "Type=exec", "-p", "Restart=on-failure", "-p", "RestartSec=5s",
                        "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes",
                        "-p", "PrivateNetwork=yes", "-p", "NoNewPrivileges=yes", "-p", "CapabilityBoundingSet=",
                        "-p", f"ReadWritePaths={status_dir}",
                        "/usr/bin/python3", "-I", "-B", str(directory / "native-status.py")], check=True, timeout=30)
    config = module["values"]((args.settings / "fan.cfg").read_bytes())
    failures = []
    # Arm the optional shutdown signal before the LED unit starts. Alert
    # installation/reload is deliberately independent of fan/LED startup.
    integration = runpy.run_path(str(directory / "host-integration.py"))
    try:
        integration["install_shutdown"](directory, args.release, args.settings, args.sha256)
    except Exception as error:
        print("shutdown integration failed: " + type(error).__name__, flush=True)
        failures.append("shutdown integration")
    for service in ("fan", "led", "mqtt", "button"):
        if service not in module["ENABLE_KEYS"]:
            continue
        key = module["ENABLE_KEYS"][service]
        if args.start_services is not None and service not in args.start_services:
            print(service + " remains inactive during release activation")
            continue
        if config.get(key) == "1":
            try:
                module["Admin"](args.release, args.settings, args.sha256).start(service)
            except Exception as error:
                print(service + " startup failed: " + type(error).__name__, flush=True)
                failures.append(service)
        else:
            print(service + " remains disabled by its saved setting")
    if args.start_services is None and config.get("fan_control") == "1" and "fan" not in failures:
        try:
            verify_boot_fan(directory, args.release, args.settings, args.sha256)
        except Exception as error:
            print("fan boot verification failed: " + type(error).__name__, flush=True)
            failures.append("fan")
    try:
        integration["install_and_schedule_alerts"](directory, args.settings)
    except Exception as error:
        print("alert integration failed: " + type(error).__name__, flush=True)
        failures.append("alert integration")
    if failures:
        raise RuntimeError("native services failed to start: " + ", ".join(failures))


if __name__ == "__main__":
    main()
