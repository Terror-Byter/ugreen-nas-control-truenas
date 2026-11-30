#!/usr/bin/python3
"""Preview/apply an upstream fan profile with atomic persistence and rollback.

Uses the verified native CLI for profile parsing and validation, in a device-free
systemd unit. Imported profiles cannot change fan_control or MQTT credentials.
"""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import time
import uuid


support = runpy.run_path(str(Path(__file__).with_name("control-service.py")))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def merge_config(original, values, v2, reset=()):
    if not isinstance(reset, (list, tuple)) or len(reset) > 128:
        raise ValueError("invalid reset keys")
    for key in reset:
        if not isinstance(key,str) or not re.fullmatch(r"(?:(?:cpu|case)_|fan\.fan[0-9]+\.)(?:input|deadband|start_pct|start_ms|min_run|up_step|down_step|on_missing|allow_off)|quiet_(?:enabled|from|to|days|cap|scope)|job_(?:mover|parity)(?:_pct)?",key):
            raise ValueError("invalid reset key")
    if not isinstance(values, dict) or not values:
        raise ValueError("empty profile plan")
    updates = dict(values)
    if v2:
        updates["cfg_version"] = "2"
    for key in reset: updates.pop(key, None)
    for key, value in updates.items():
        if not isinstance(key, str) or not re.fullmatch(r"[a-z][a-z0-9_.]*", key):
            raise ValueError("invalid setting key")
        if key == "fan_control" or key.startswith("mqtt_"):
            raise ValueError("profile cannot change control opt-in or MQTT settings")
        if not isinstance(value, str) or any(c in value for c in '\r\n"\x00'):
            raise ValueError("invalid setting value")
    lines = []
    for line in original.decode("utf-8").splitlines():
        key, sep, _ = line.partition("=")
        if sep and (key.strip() in updates or key.strip() in reset):
            # Remove duplicates as well; the native parser uses the last value.
            continue
        lines.append(line)
    lines.extend(f'{key}="{value}"' for key, value in sorted(updates.items()))
    return ("\n".join(lines) + "\n").encode()


def atomic_write(path, data):
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".settings-", delete=False) as file:
        temp = Path(file.name)
        try:
            os.fchmod(file.fileno(), 0o600)
            file.write(data); file.flush(); os.fsync(file.fileno())
            os.replace(temp, path)
            directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)
        finally:
            temp.unlink(missing_ok=True)


def commit(settings, expected, data):
    path = settings / "fan.cfg"
    original = path.read_bytes()
    if sha(original) != expected:
        raise ValueError("settings changed since preview; preview again")
    if data == original:
        return {"changed":False, "settings_sha256":expected}
    backup = settings / ("fan.cfg.backup-" + uuid.uuid4().hex)
    atomic_write(backup, original)
    atomic_write(path, data)
    return {"changed":True, "settings_sha256":sha(data), "backup":str(backup)}


def script_file(settings, name, content=None, expected=None):
    """Read or atomically install a named sensor script; never execute it."""
    if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9_-]{1,32}", name):
        raise ValueError("script name must use a-z, 0-9, _ or - (1–32 characters)")
    folder = settings / "sensors.d"
    if folder.exists() or folder.is_symlink():
        support["protected"](folder, directory=True)
    path = folder / name
    original = None
    if path.exists() or path.is_symlink():
        support["protected"](path)
        if path.stat().st_size > 8192:
            raise ValueError("script exceeds editor limit (8192 bytes)")
        original = path.read_bytes()
    if content is None:
        return {"name":name, "content":original.decode("utf-8") if original is not None else "", "sha256":sha(original) if original is not None else None, "exists":original is not None, "backups":script_backups(settings, name)}
    if not isinstance(content, str) or not content or len(content.encode("utf-8")) > 8192 or "\x00" in content or "\r" in content:
        raise ValueError("script must be UTF-8 text with LF lines, no NUL, at most 8192 bytes")
    if expected != (sha(original) if original is not None else None):
        raise ValueError("script changed; load it again before saving")
    first = content.split("\n", 1)[0]
    allowed = {"#!/bin/sh", "#!/usr/bin/sh", "#!/bin/bash", "#!/usr/bin/bash", "#!/usr/bin/php", "#!/usr/local/bin/php", "#!/usr/bin/env sh", "#!/usr/bin/env bash", "#!/usr/bin/env php", "#!/bin/env sh", "#!/bin/env bash", "#!/bin/env php"}
    if first not in allowed:
        raise ValueError("use a supported sh, bash or php shebang without arguments")
    data = content.encode("utf-8")
    if not folder.exists():
        folder.mkdir(mode=0o700)
    backup = None
    if original is not None and data != original:
        backup = ".backup-" + name + "-" + uuid.uuid4().hex
        atomic_write(folder / backup, original)
    if data != original:
        atomic_write(path, data)
    return {"name":name, "sha256":sha(data), "changed":data != original, "backup":backup}


def script_backups(settings, name, limit=100):
    result = []
    for path in (settings / "sensors.d").glob(".backup-" + name + "-*"):
        if not re.fullmatch(r"\.backup-" + re.escape(name) + r"-[0-9a-f]{32}", path.name):
            continue
        support["protected"](path)
        if path.stat().st_size <= 8192:
            result.append({"name":path.name, "sha256":sha(path.read_bytes()), "modified":path.stat().st_mtime})
        if len(result) > 1000:
            raise ValueError("more than 1000 backups; archive them before using retention")
    rows = sorted(result, key=lambda row: (row["modified"], row["name"]), reverse=True)
    return rows if limit is None else rows[:limit]


def script_retention(settings, name, keep, token=None, confirm=False):
    """Explicit review/apply cleanup; always retain at least one recovery version."""
    if type(keep) is not int or not 1 <= keep <= 100:
        raise ValueError("keep must be an integer from 1 to 100")
    current = script_file(settings, name)
    rows = script_backups(settings, name, limit=None)
    removed = rows[keep:]
    state = {"name":name,"current":current["sha256"],"keep":keep,"backups":rows}
    digest = sha(json.dumps(state, sort_keys=True, separators=(",", ":")).encode())
    plan = {"name":name,"keep":keep,"total":len(rows),"remove":removed,"token":digest}
    if token is None:
        return plan
    if token != digest:
        raise ValueError("script or backups changed; preview retention again")
    if confirm is not True:
        raise ValueError("confirm permanent backup deletion after reviewing the plan")
    for row in removed:
        (settings / "sensors.d" / row["name"]).unlink()
    if removed:
        fd = os.open(settings / "sensors.d", os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
    return {"removed":len(removed), "retained":len(rows)-len(removed)}


def script_backup(settings, name, backup, expected):
    """Read an identified backup without restoring or executing it."""
    if not isinstance(name, str) or not re.fullmatch(r"[a-z0-9_-]{1,32}", name):
        raise ValueError("invalid script name")
    if not isinstance(backup, str) or not re.fullmatch(r"\.backup-" + re.escape(name) + r"-[0-9a-f]{32}", backup):
        raise ValueError("choose a backup belonging to this script")
    folder = support["protected"](settings / "sensors.d", directory=True)
    path = support["protected"](folder / backup)
    if path.stat().st_size > 8192:
        raise ValueError("backup exceeds editor limit")
    data = path.read_bytes()
    if sha(data) != expected:
        raise ValueError("backup changed; reload before reading or restoring")
    return {"name":backup, "content":data.decode("utf-8"), "sha256":sha(data), "bytes":len(data)}


def script_change(settings, name, expected, action, backup=None, backup_expected=None):
    current = script_file(settings, name)
    if current["sha256"] != expected:
        raise ValueError("script changed; load it again before changing it")
    folder = settings / "sensors.d"
    if action == "restore":
        value = script_backup(settings, name, backup, backup_expected)
        script_file(settings, name, value["content"], expected)
    elif action == "delete":
        if not current["exists"]:
            raise ValueError("script is already absent")
        # Keep a recoverable copy before removing the active filename.
        atomic_write(folder / (".backup-" + name + "-" + uuid.uuid4().hex), current["content"].encode("utf-8"))
        (folder / name).unlink()
        fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)
    else:
        raise ValueError("unknown script operation")
    return script_file(settings, name)


def input_choices(release, settings, digest, command="inputs"):
    if command not in ("inputs", "ui-config"): raise ValueError("invalid read-only command")
    """List existing native inputs without executing scripts or opening control devices."""
    support["command"](release, settings, digest)
    args = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect",
            "--unit=ugreen-inputs-" + uuid.uuid4().hex,
            "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes",
            "-p", "PrivateNetwork=yes", "-p", "CapabilityBoundingSet=", "-p", "NoNewPrivileges=yes",
            "-p", "RuntimeMaxSec=10s", "-p", "TimeoutStopSec=2s",
            "-p", f"BindReadOnlyPaths={settings}:/run/ugreen-native-settings",
            str(release / "ugreen-nas"), "fan", command]
    result = subprocess.run(args, capture_output=True, check=True, timeout=15)
    value = json.loads(result.stdout)
    if not isinstance(value, dict) or value.get("ok") is not True:
        raise ValueError("native sensor list unavailable")
    return value


def led_view(release, settings, digest, command):
    """Original LED UI data; never probes or writes the controller."""
    if command not in ("status-readonly", "bays"): raise ValueError("invalid LED reading")
    support["command"](release, settings, digest)
    args = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect",
            "--unit=ugreen-led-view-" + uuid.uuid4().hex,
            "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes",
            "-p", "RestrictAddressFamilies=AF_UNIX AF_NETLINK", "-p", "IPAddressDeny=any", "-p", "CapabilityBoundingSet=", "-p", "NoNewPrivileges=yes",
            "-p", "RuntimeMaxSec=10s", "-p", "TimeoutStopSec=2s",
            "-p", f"BindReadOnlyPaths={settings}:/run/ugreen-native-settings",
            "-p", "BindReadOnlyPaths=-/dev/disk",
            str(release / "ugreen-nas"), "led-ctl", command]
    result = subprocess.run(args, capture_output=True, check=True, timeout=15)
    value = json.loads(result.stdout)
    if command == "bays":
        if not isinstance(value, list): raise ValueError("native LED bays unavailable")
        return {"ok":True,"bays":value}
    if not isinstance(value, dict) or value.get("ok") is not True:
        raise ValueError("native LED status unavailable")
    return value


def input_test(release, settings, digest, spec):
    """Explicit one-shot native test; never used by sensor polling."""
    if not isinstance(spec, str) or not spec or len(spec) > 1024 or any(ord(c) < 32 for c in spec):
        raise ValueError("invalid sensor expression")
    support["command"](release, settings, digest)
    args = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect",
            "--unit=ugreen-input-test-" + uuid.uuid4().hex,
            "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes",
            "-p", "PrivateNetwork=yes", "-p", "CapabilityBoundingSet=", "-p", "NoNewPrivileges=yes",
            "-p", "RuntimeMaxSec=10s", "-p", "TimeoutStopSec=2s",
            "-p", "RuntimeDirectory=ugreen-input-tests", "-p", "RuntimeDirectoryMode=0700",
            "-p", "RuntimeDirectoryPreserve=yes",
            "-p", f"BindReadOnlyPaths={settings}:/run/ugreen-native-settings",
            str(release / "ugreen-nas"), "fan", "input-test", spec]
    result = subprocess.run(args, capture_output=True, timeout=15)
    try:
        value = json.loads(result.stdout)
    except (ValueError, UnicodeError):
        raise ValueError("sensor test failed or timed out") from None
    if not isinstance(value, dict) or value.get("ok") is not True:
        raise ValueError(str(value.get("error", "sensor test rejected"))[:512] if isinstance(value, dict) else "sensor test rejected")
    return value


def identify_action(release, settings, digest, bay, start):
    if bay not in ('disk1','disk2','disk3','disk4'):
        raise ValueError('select bay 1 through 4')
    unit='ugreen-native-identify-'+bay
    def unit_state():
        result=subprocess.run(['systemctl','show',unit,'--property=LoadState','--property=ActiveState'],capture_output=True,text=True,check=True,timeout=5)
        return dict(line.split('=',1) for line in result.stdout.splitlines() if '=' in line)
    if not start:
        if unit_state().get('LoadState')!='not-found': subprocess.run(['systemctl','stop',unit],capture_output=True,check=True,timeout=25)
        failed=subprocess.run(['systemctl','is-failed','--quiet',unit],capture_output=True)
        if failed.returncode==0: raise ValueError('Identification restoration failed; check the native service log')
        return {'running':False,'bay':bay}
    # A finished transient unit may still be running ExecStopPost/being collected.
    # Wait for its restoration before reusing the bay's unit name.
    for _ in range(30):
        state=unit_state()
        if state.get('LoadState')=='not-found': break
        if state.get('ActiveState') in ('active','activating'): raise ValueError('This bay is already being identified; stop it first')
        time.sleep(0.1)
    else: raise ValueError('Previous identification is still finishing; try again shortly')
    args=support['command'](release,settings,digest,'led')
    args=[arg for arg in args if not arg.startswith('--description=')]
    args[1]='--unit='+unit
    position=args.index('/usr/bin/python3')
    args[position:position]=['--collect','--property','BindsTo=ugreen-native-led.service','--property','After=ugreen-native-led.service',
        '--property','RuntimeMaxSec=25s','--property','ExecStopPost='+str(release/'ugreen-nas')+' led-ctl identify-stop '+bay]
    args+=['--identify',bay]
    subprocess.run(args,capture_output=True,check=True,timeout=10)
    return {'running':True,'bay':bay,'seconds':15}


def shutdown_test_action(release, settings, digest):
    unit='ugreen-native-shutdown-test'
    state=subprocess.run(['systemctl','show',unit,'--property=LoadState','--value'],capture_output=True,text=True,check=True,timeout=5)
    if state.stdout.strip()!='not-found': raise ValueError('Previous LED test is still active or finishing')
    args=support['command'](release,settings,digest,'led')
    args=[arg for arg in args if not arg.startswith('--description=')]
    args[1]='--unit='+unit
    position=args.index('/usr/bin/python3')
    args[position:position]=['--collect','--property','BindsTo=ugreen-native-led.service','--property','After=ugreen-native-led.service',
        '--property','RuntimeMaxSec=20s','--property','ExecStopPost='+str(release/'ugreen-nas')+' led-ctl power-restore']
    args+=['--shutdown-test']
    subprocess.run(args,capture_output=True,check=True,timeout=10)
    return {'running':True,'seconds':6}


def mqtt_test(release, settings, digest, request):
    support["command"](release, settings, digest)
    args=["systemd-run","--quiet","--wait","--pipe","--collect","--unit=ugreen-mqtt-test-"+uuid.uuid4().hex,
          "-p","ProtectSystem=strict","-p","ProtectHome=yes","-p","PrivateDevices=yes",
          "-p","CapabilityBoundingSet=","-p","NoNewPrivileges=yes","-p","RuntimeMaxSec=15s","-p","TimeoutStopSec=2s",
          str(release/"ugreen-nas"),"fan","mqtt-test","--stdin"]
    # Credentials travel only over the private stdin pipe, never command arguments or saved files.
    result=subprocess.run(args,input=json.dumps(request).encode(),capture_output=True,timeout=20)
    try: value=json.loads(result.stdout)
    except ValueError: raise ValueError("MQTT connection test failed or timed out") from None
    if result.returncode or not isinstance(value,dict) or value.get('ok') is not True:
        raise ValueError("MQTT connection test rejected")
    return {"connected":value.get("connected") is True,"reason":str(value.get("reason",""))[:512]}


def hardware_action(release, settings, digest, action, mode=None):
    """Bounded front-panel/AC-loss operations using the upstream model checks."""
    support["command"](release, settings, digest)
    if action not in ("panel.read", "power.read", "power.set"):
        raise ValueError("unknown hardware action")
    if action == "power.set" and mode not in ("on", "off", "last"):
        raise ValueError("invalid power recovery mode")
    # This native adapter targets the GT; other board mappings need their own device policy.
    model = Path("/sys/class/dmi/id/product_name").read_text().strip()
    if model != "DXP4800 GT":
        raise ValueError("native front-panel adapter is not validated for this model")
    panel = action == "panel.read"
    args = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect",
            "--unit=ugreen-hardware-" + uuid.uuid4().hex,
            "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateNetwork=yes",
            "-p", "NoNewPrivileges=yes", "-p", "CapabilityBoundingSet=CAP_SYS_RAWIO",
            "-p", "DevicePolicy=closed", "-p", "DeviceAllow=/dev/mem r" if panel else "DeviceAllow=/dev/port rw",
            "-p", "RuntimeMaxSec=10s", "-p", "TimeoutStopSec=2s", "-p", "UMask=0077",
            "-p", "ReadWritePaths=/run",
            "-p", f"{'BindPaths' if action == 'power.set' else 'BindReadOnlyPaths'}={settings}:/run/ugreen-native-settings",
            str(release / "ugreen-nas")]
    args += ["panel", "buttons"] if panel else ["fan", "power-on-ac"]
    if action == "power.set": args += ["set", mode]
    result = subprocess.run(args, capture_output=True, timeout=15)
    output = result.stdout.decode("utf-8", errors="replace")
    if panel:
        match = re.search(r"^power (held|released|unreadable), reset (held|released|unreadable)$", output, re.M)
        if result.returncode or not match: raise ValueError("front-panel reading unavailable")
        return {"ok":True, "model":model, "power":match[1], "reset":match[2]}
    try: value = json.loads(output)
    except ValueError: raise ValueError("power recovery command failed or timed out") from None
    if result.returncode or not isinstance(value, dict) or value.get("ok") is not True:
        raise ValueError(str(value.get("error", "power recovery command rejected"))[:512] if isinstance(value, dict) else "invalid power recovery response")
    return value


def profile_command(release, settings, digest, profile, action, token=None):
    # Reuse the root ownership, complete settings-tree and binary digest checks.
    support["command"](release, settings, digest)
    if profile is not None:
        profile = support["protected"](profile)
    args = ["systemd-run", "--quiet", "--wait", "--pipe", "--collect",
            "--unit=ugreen-profile-" + uuid.uuid4().hex,
            "-p", "ProtectSystem=strict", "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes",
            "-p", "PrivateNetwork=yes", "-p", "CapabilityBoundingSet=", "-p", "NoNewPrivileges=yes",
            "-p", "RuntimeMaxSec=20s", "-p", "TimeoutStopSec=5s",
            "-p", f"BindReadOnlyPaths={settings}:/run/ugreen-native-settings",
            str(release / "ugreen-nas"), "fan", "profile", action]
    if profile is not None:
        args += ["--stdin", "--name", profile.name]
    if token:
        args += ["--token", token]
    result = subprocess.run(args, input=profile.read_bytes() if profile is not None else None, capture_output=True, check=True, timeout=30)
    value = json.loads(result.stdout)
    if not isinstance(value, dict) or (action != "export" and value.get("ok") is not True):
        raise ValueError("native CLI rejected the profile")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("preview", "apply", "rollback"))
    parser.add_argument("release", type=Path)
    parser.add_argument("settings", type=Path)
    parser.add_argument("sha256")
    parser.add_argument("file", type=Path, help="profile JSON, or a backup file for rollback")
    parser.add_argument("--token")
    parser.add_argument("--expected-sha256")
    options = parser.parse_args()
    support["command"](options.release, options.settings, options.sha256)
    lock = options.settings / ".settings.lock"
    descriptor = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "r+") as file:
        fcntl.flock(file, fcntl.LOCK_EX)
        # Revalidate inside the lock before reading or mutating persistent files.
        support["command"](options.release, options.settings, options.sha256)
        original = (options.settings / "fan.cfg").read_bytes()
        if options.action == "preview":
            result = profile_command(options.release, options.settings, options.sha256, options.file, "preview")
            result["settings_sha256"] = sha(original)
        else:
            if options.expected_sha256 != sha(original):
                raise ValueError("settings changed since preview; preview again")
            if options.action == "apply":
                if not options.token:
                    raise ValueError("the preview token is required")
                plan = profile_command(options.release, options.settings, options.sha256, options.file, "apply", options.token)
                data = merge_config(original, plan["values"], plan.get("v2") is True)
            else:
                backup = support["protected"](options.file)
                if backup.parent != options.settings or not re.fullmatch(r"fan.cfg.backup-[0-9a-f]{32}", backup.name):
                    raise ValueError("rollback requires a backup from this settings directory")
                data = backup.read_bytes()
            result = commit(options.settings, options.expected_sha256, data)
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
