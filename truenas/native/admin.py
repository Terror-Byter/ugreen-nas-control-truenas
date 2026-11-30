#!/usr/bin/python3
"""Local, peer-checked administration socket. No arbitrary commands or paths."""
import argparse
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import socket
import socketserver
import struct
import subprocess
import tempfile
import uuid
import time

helpers = runpy.run_path(str(Path(__file__).with_name("settings.py")))
support = helpers["support"]
validate_led = runpy.run_path(str(Path(__file__).with_name("led-settings.py")))["validate"]
calibration = runpy.run_path(str(Path(__file__).with_name("calibration-service.py")))
UNITS = {"fan": "ugreen-native-control.service", "mqtt": "ugreen-native-mqtt.service", "led": "ugreen-native-led.service", "button": "ugreen-native-button.service"}
ENABLE_KEYS = {"fan":"fan_control", "mqtt":"mqtt_enabled", "led":"native_led_enabled", "button":"panel_power_shutdown"}
BOOL_KEYS = {"preserve_led_shutdown", "native_led_enabled", "panel_power_shutdown","fan_control", "mqtt_enabled", "mqtt_tls", "mqtt_control", "mqtt_control_updates", "mqtt_control_containers"}
TEXT_KEYS = {"mqtt_host", "mqtt_user", "mqtt_pass", "mqtt_name"}


def values(data):
    result = {}
    for line in data.decode().splitlines():
        key, sep, value = line.partition("=")
        if sep:
            result[key.strip()] = value.strip().strip('"')
    return result


def patch_config(data, patch):
    if not isinstance(patch, dict) or not patch:
        raise ValueError("provide settings to change")
    for key, value in patch.items():
        if key not in BOOL_KEYS | TEXT_KEYS | {"mqtt_port", "mqtt_interval", "panel_power_hold"}:
            raise ValueError("unknown setting")
        if not isinstance(value, str) or len(value) > 512 or any(c in value for c in '\r\n"\x00'):
            raise ValueError("invalid setting value")
        if key in BOOL_KEYS and value not in ("0", "1"):
            raise ValueError("boolean settings require 0 or 1")
        if key == "panel_power_hold" and (not re.fullmatch(r"[1-3](?:\.[0-9]{1,3})?", value) or not 1 <= float(value) <= 3):
            raise ValueError("button hold must be 1–3 seconds")
        if key == "mqtt_port" and (not re.fullmatch(r"[0-9]+", value) or not 1 <= int(value) <= 65535):
            raise ValueError("invalid MQTT port")
        if key == "mqtt_interval" and (not re.fullmatch(r"[0-9]+", value) or not 2 <= int(value) <= 60):
            raise ValueError("MQTT interval must be 2–60 seconds")
        if key == "mqtt_name" and not re.fullmatch(r"[a-zA-Z0-9_-]*", value):
            raise ValueError("invalid MQTT name")
    lines = [line for line in data.decode().splitlines() if line.partition("=")[0].strip() not in patch]
    lines += [f'{key}="{value}"' for key, value in sorted(patch.items())]
    return ("\n".join(lines) + "\n").encode()


class Admin:
    def __init__(self, release, settings, digest):
        self.release, self.settings, self.digest = Path(release), Path(settings), digest
        support["command"](self.release, self.settings, digest)

    def unit_state(self, name):
        result = subprocess.run(["systemctl", "show", UNITS[name], "-p", "ActiveState", "--value"],
                                capture_output=True, text=True, timeout=5, check=True)
        return result.stdout.strip() or "inactive"

    def status(self):
        data = (self.settings / "fan.cfg").read_bytes()
        config = values(data)
        public = {key:config.get(key, "0" if key in BOOL_KEYS else "") for key in BOOL_KEYS | TEXT_KEYS | {"mqtt_port", "mqtt_interval", "panel_power_hold"} if key != "mqtt_pass"}
        public["preserve_led_shutdown"] = config.get("preserve_led_shutdown", "1")
        public["mqtt_password_set"] = bool(config.get("mqtt_pass"))
        native_status = {"state":"unavailable"}
        try:
            snapshot = json.loads(Path("/run/ugreen-native-status/status.json").read_text())
            age = time.time() - snapshot["time"]
            if snapshot.get("schema") == 1 and 0 <= age <= 30:
                native_status = {"state":"fresh", "sources":snapshot["sources"], "disk_count":len(snapshot["disks"]),
                                 "scans":snapshot["scans"], "warnings":snapshot["warnings"], "critical":snapshot["critical"], "disks":snapshot["disks"]}
        except (OSError, ValueError, KeyError, TypeError):
            pass
        led_path = self.settings / "leds.cfg"
        led_data = led_path.read_bytes() if led_path.exists() else b''
        return {"native_status":native_status, "led_settings":values(led_data), "led_sha256":helpers["sha"](led_data),
                "led_backups":sorted(p.name for p in self.settings.glob("leds.cfg.backup-*")), "settings_sha256":helpers["sha"](data), "settings":public,
                "services":{name:self.unit_state(name) for name in UNITS},
                "backups":sorted(p.name for p in self.settings.glob("fan.cfg.backup-*"))}

    def profile(self, body, action):
        profile = body.get("profile")
        if not isinstance(profile, dict):
            raise ValueError("provide a profile object")
        # root-only temporary file in the protected settings directory.
        with tempfile.TemporaryDirectory(prefix="profile-", dir=self.settings) as tmp:
            path = Path(tmp) / "profile.json"
            path.write_text(json.dumps(profile)); path.chmod(0o600)
            return helpers["profile_command"](self.release, self.settings, self.digest, path, action, body.get("token"))

    def start(self, name):
        key = ENABLE_KEYS[name]
        if values((self.settings / "fan.cfg").read_bytes()).get(key) != "1":
            raise ValueError("enable the service in settings first")
        if self.unit_state(name) == "active":
            return
        subprocess.run(["/usr/bin/python3", "-I", "-B", str(Path(__file__).with_name("control-service.py")),
                        str(self.release), str(self.settings), self.digest, "--service", name, "--start"],
                       check=True, capture_output=True, timeout=35)

    def handle(self, body):
        if not isinstance(body, dict) or not isinstance(body.get("action"), str):
            raise ValueError("invalid request")
        allowed = {
            "led.shutdown.test":{"action","expected","confirm"}, "led.identify":{"action","bay","expected","confirm"}, "led.identify.stop":{"action","bay"},
            "profile.import":{"action","content"},
            "mqtt.test":{"action","values","clear_password"},
            "smart.ack":{"action","device","identity","errors","smart","expected"},
            "panel.read":{"action"}, "power.read":{"action"}, "power.set":{"action","mode","expected","confirm"},
            "calibration.status":{"action"}, "calibration.start":{"action","expected"}, "calibration.cancel":{"action"},
            "scripts.retention.preview":{"action","name","keep"}, "scripts.retention.apply":{"action","name","keep","token","confirm"},
            "scripts.backup":{"action","name","backup","backup_expected"},
            "scripts.restore":{"action","name","expected","backup","backup_expected"}, "scripts.delete":{"action","name","expected"},
            "scripts.read":{"action","name"}, "scripts.save":{"action","name","content","expected"},
            "ui.led":{"action"}, "ui.bays":{"action"}, "ui.config":{"action"}, "inputs.test":{"action","spec"}, "inputs.list":{"action"}, "status":{"action"}, "profile.export":{"action"}, "profile.preview":{"action","profile"},
            "profile.apply":{"action","profile","token","expected","reset"},
            "settings.patch":{"action","values","expected"},
            "settings.rollback":{"action","backup","expected"},
            "led.patch":{"action","values","expected"}, "led.rollback":{"action","backup","expected"},
            "host.cleanup.plan":{"action"}, "host.cleanup.apply":{"action","expected","confirm"},
            "service.start":{"action","service","expected"}, "service.stop":{"action","service"},
        }
        action = body["action"]
        if action not in allowed or set(body) - allowed[action]:
            raise ValueError("unknown action or argument")
        if action in ("host.cleanup.plan", "host.cleanup.apply"):
            directory = Path(__file__).resolve().parent
            integration = runpy.run_path(str(directory / "host-integration.py"))
            args = (directory, self.release, self.settings, self.digest)
            if action == "host.cleanup.plan":
                tasks, token = integration["active_host_cleanup"](*args)
                return {"tasks": [task["comment"] for task in tasks], "expected": token}
            if body.get("confirm") is not True:
                raise ValueError("explicit host cleanup confirmation required")
            return integration["queue_cleanup"](*args, body.get("expected"))
        if action == "status":
            return self.status()
        if action == "calibration.status":
            return calibration["status"]()
        if action == "calibration.cancel":
            return calibration["cancel"](self.release, self.settings, self.digest)
        if action == "led.identify.stop":
            return helpers['identify_action'](self.release,self.settings,self.digest,body.get('bay'),False)
        if action == "service.stop":
            name = body.get("service")
            if name not in UNITS:
                raise ValueError("unknown service")
            if self.unit_state(name) not in ("inactive", "failed"):
                subprocess.run(["systemctl", "stop", UNITS[name]], check=True, capture_output=True, timeout=30)
            return self.status()
        descriptor = os.open(self.settings / ".settings.lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(descriptor, "r+") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            support["command"](self.release, self.settings, self.digest)
            data = (self.settings / "fan.cfg").read_bytes()
            if action not in ("ui.led", "ui.bays", "ui.config", "profile.import", "mqtt.test", "panel.read", "power.read", "inputs.list", "scripts.read", "scripts.backup", "scripts.retention.preview", "profile.export", "profile.preview") and calibration["active"]():
                raise ValueError("calibration is running; cancel it before changing settings")
            if action == 'led.shutdown.test':
                if body.get('confirm') is not True: raise ValueError('confirm you are watching the LEDs')
                if self.unit_state('led')!='active': raise ValueError('start the LED service before testing')
                original=(self.settings/'leds.cfg').read_bytes()
                if body.get('expected')!=helpers['sha'](original): raise ValueError('LED settings changed; reload again')
                return helpers['shutdown_test_action'](self.release,self.settings,self.digest)
            if action == 'led.identify':
                if body.get('confirm') is not True: raise ValueError('confirm you are watching the LEDs')
                if self.unit_state('led')!='active': raise ValueError('start the LED service before identifying a bay')
                original=(self.settings/'leds.cfg').read_bytes()
                if body.get('expected')!=helpers['sha'](original): raise ValueError('LED settings changed; reload again')
                return helpers['identify_action'](self.release,self.settings,self.digest,body.get('bay'),True)
            if action in ("led.patch", "led.rollback", "smart.ack"):
                path = self.settings / "leds.cfg"
                original = path.read_bytes() if path.exists() else b''
                if body.get("expected") != helpers["sha"](original):
                    raise ValueError("LED settings changed; reload again")
                if action in ("led.patch", "smart.ack"):
                    if action == "smart.ack":
                        snapshot = self.status()["native_status"]
                        if not isinstance(body.get("device"), str) or not re.fullmatch(r"(?:sd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)", body["device"]):
                            raise ValueError("invalid disk name")
                        disk = snapshot.get("disks", {}).get(body["device"])
                        if snapshot.get("state") != "fresh" or not all(snapshot.get("sources", {}).get(k) for k in ("disks","pools","alerts")):
                            raise ValueError("fresh disk, pool and alert readings are required")
                        if not isinstance(disk, dict) or not re.fullmatch(r"[a-f0-9]{64}", str(disk.get("identity", ""))) or body.get("identity") != disk["identity"]:
                            raise ValueError("disk identity changed; reload before acknowledging")
                        if type(body.get("errors")) is not int or type(body.get("smart")) is not bool or body["errors"] != disk.get("errors") or body["smart"] != disk.get("smart"):
                            raise ValueError("disk readings changed; review them again")
                        patch = {"smart_ack_" + disk["identity"]:f'failed={int(disk["smart"])} errors={disk["errors"]}'}
                    else:
                        patch = validate_led(body.get("values"))
                    merged = values(original); merged.update(patch); validate_led(merged)
                    updated = ("\n".join(f'{k}="{v}"' for k,v in sorted(merged.items())) + "\n").encode()
                else:
                    name = body.get("backup")
                    if not isinstance(name, str) or not re.fullmatch(r"leds.cfg.backup-[0-9a-f]{32}", name):
                        raise ValueError("invalid LED backup")
                    updated = support["protected"](self.settings / name).read_bytes()
                if updated != original:
                    helpers["atomic_write"](self.settings / ("leds.cfg.backup-" + uuid.uuid4().hex), original)
                    helpers["atomic_write"](path, updated)
                return self.status()
            if action in ("scripts.retention.preview", "scripts.retention.apply"):
                if action.endswith("apply") and (not isinstance(body.get("token"), str) or body.get("confirm") is not True):
                    raise ValueError("review the retention plan and confirm permanent deletion")
                return helpers["script_retention"](self.settings, body.get("name"), body.get("keep"), body.get("token") if action.endswith("apply") else None, body.get("confirm", False))
            if action == "scripts.backup":
                return helpers["script_backup"](self.settings, body.get("name"), body.get("backup"), body.get("backup_expected"))
            if action in ("scripts.read", "scripts.save", "scripts.restore", "scripts.delete"):
                if action != "scripts.read":
                    if self.unit_state("fan") not in ("inactive", "failed"):
                        raise ValueError("stop the fan service before editing sensor scripts")
                    if action != "scripts.save":
                        if "expected" not in body:
                            raise ValueError("loaded script revision required")
                        return helpers["script_change"](self.settings, body.get("name"), body["expected"], action.split(".")[1], body.get("backup"), body.get("backup_expected"))
                    if "content" not in body or not isinstance(body["content"], str) or "expected" not in body:
                        raise ValueError("script content and loaded revision required")
                    return helpers["script_file"](self.settings, body.get("name"), body["content"], body["expected"])
                return helpers["script_file"](self.settings, body.get("name"))
            if action == "inputs.test":
                return helpers["input_test"](self.release, self.settings, self.digest, body.get("spec"))
            if action == "mqtt.test":
                draft = body.get("values")
                keys={"mqtt_host","mqtt_port","mqtt_user","mqtt_pass","mqtt_tls"}
                if not isinstance(draft,dict) or set(draft)-keys or type(body.get("clear_password",False)) is not bool:
                    raise ValueError("invalid MQTT test fields")
                patch_config(data,draft)
                host=draft.get("mqtt_host","").strip()
                if not host or len(host)>253 or not re.fullmatch(r"[A-Za-z0-9._:-]+",host):
                    raise ValueError("enter a broker host name or IP address")
                saved=values(data); password="" if body.get("clear_password",False) else draft.get("mqtt_pass","")
                same_endpoint=all(draft.get(key,default)==saved.get(key,default) for key,default in (("mqtt_host",""),("mqtt_user",""),("mqtt_port","1883"),("mqtt_tls","0")))
                if not password and not body.get("clear_password",False) and same_endpoint: password=saved.get("mqtt_pass","")
                return helpers["mqtt_test"](self.release,self.settings,self.digest,{"host":host,"port":int(draft.get("mqtt_port","1883")),"tls":draft.get("mqtt_tls")=="1","user":draft.get("mqtt_user",""),"pass":password})
            if action in ("panel.read", "power.read"):
                return helpers["hardware_action"](self.release, self.settings, self.digest, action)
            if action in ("ui.led", "ui.bays"):
                result=helpers["led_view"](self.release, self.settings, self.digest, "status-readonly" if action == "ui.led" else "bays")
                if action == "ui.led": result["settings_saved"]=(self.settings/"leds.cfg").is_file()
                return result
            if action == "ui.config":
                return helpers["input_choices"](self.release, self.settings, self.digest, "ui-config")
            if action == "inputs.list":
                return helpers["input_choices"](self.release, self.settings, self.digest)
            if action == "profile.import":
                content=body.get("content")
                if not isinstance(content,str) or not content or len(content.encode())>32768 or "\x00" in content:
                    raise ValueError("provide a profile smaller than 32 KiB")
                with tempfile.TemporaryDirectory(prefix="profile-import-",dir=self.settings) as tmp:
                    path=Path(tmp)/"upload.cfg"; path.write_text(content); path.chmod(0o600)
                    return helpers["profile_command"](self.release,self.settings,self.digest,path,"preview")
            if action == "profile.export":
                return helpers["profile_command"](self.release, self.settings, self.digest, None, "export")
            if action == "profile.preview":
                result = self.profile(body, "preview")
                result["settings_sha256"] = helpers["sha"](data)
                return result
            if body.get("expected") != helpers["sha"](data):
                raise ValueError("settings changed; reload and preview again")
            if action == "power.set":
                if body.get("confirm") is not True or body.get("mode") not in ("on", "off", "last"):
                    raise ValueError("select and confirm a power recovery mode")
                return helpers["hardware_action"](self.release, self.settings, self.digest, action, body["mode"])
            if action == "calibration.start":
                if values(data).get("fan_control") != "1":
                    raise ValueError("enable fan control before calibration")
                return calibration["start"](self.release, self.settings, self.digest)
            if action == "service.start":
                name = body.get("service")
                if name not in UNITS:
                    raise ValueError("unknown service")
                self.start(name)
                return self.status()
            if action == "profile.apply":
                if not isinstance(body.get("token"), str) or not body["token"]:
                    raise ValueError("preview token required")
                plan = self.profile(body, "apply")
                updated = helpers["merge_config"](data, plan["values"], plan.get("v2") is True, body.get("reset", []))
            elif action == "settings.patch":
                updated = patch_config(data, body.get("values"))
            else:
                name = body.get("backup")
                if not isinstance(name, str) or not re.fullmatch(r"fan.cfg.backup-[0-9a-f]{32}", name):
                    raise ValueError("invalid backup")
                path = support["protected"](self.settings / name)
                updated = path.read_bytes()
            result = helpers["commit"](self.settings, body["expected"], updated)
            if "backup" in result:
                result["backup"] = Path(result["backup"]).name
            return result


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        self.request.settimeout(45)
        _, uid, _ = struct.unpack("3i", self.request.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if uid not in (0, 33):
            return
        try:
            raw = self.rfile.readline(65537)
            if len(raw) > 65536 or not raw.endswith(b"\n"):
                raise ValueError("request too large")
            result = self.server.admin.handle(json.loads(raw))
            response = {"ok":True,"result":result}
        except (ValueError, FileNotFoundError, BlockingIOError) as error:
            response = {"ok":False,"error":str(error)}
        except Exception as error:
            print("Native operation failed: " + type(error).__name__, flush=True)
            # Never include command arguments, profile contents or credentials.
            response = {"ok":False,"error":"Native operation failed; inspect the service journal before retrying"}
        self.wfile.write(json.dumps(response).encode() + b"\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release"); parser.add_argument("settings"); parser.add_argument("sha256")
    args = parser.parse_args()
    admin = Admin(args.release, args.settings, args.sha256)
    directory = Path(args.settings).parent / "api"
    directory.mkdir(mode=0o750, exist_ok=True)
    os.chown(directory, 0, 33); directory.chmod(0o750)
    path = directory / "admin.sock"
    path.unlink(missing_ok=True)
    with socketserver.UnixStreamServer(str(path), Handler) as server:
        os.chown(path, 0, 33); path.chmod(0o660)
        server.admin = admin
        server.serve_forever()


if __name__ == "__main__":
    main()
