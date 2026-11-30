#!/usr/bin/python3
"""Real CLI administration checks against private settings; no actuator starts."""
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile


def main():
    if os.geteuid() != 0 or len(sys.argv) != 4:
        raise SystemExit("usage: test-admin.py ADMIN_RELEASE NATIVE_RELEASE CLI_SHA256")
    module = runpy.run_path(str(Path(sys.argv[1]) / "admin.py"))
    with tempfile.TemporaryDirectory(prefix="admin-fixture.", dir="/mnt/services/ugreen-native") as tmp:
        root = Path(tmp)
        config = root / "fan.cfg"
        original = b'fan_control="0"\nmode="bios"\nmqtt_enabled="0"\nmqtt_pass="fixture-secret"\n'
        config.write_bytes(original); config.chmod(0o600)
        admin = module["Admin"](sys.argv[2], root, sys.argv[3])
        status = admin.handle({"action":"status"})
        assert "fixture-secret" not in json.dumps(status)
        exported = admin.handle({"action":"profile.export"})
        assert exported["schema"] == 1 and "fan" in exported
        profile = {"schema":1,"kind":"ugreen-nas-fan-profile","model":"DXP4800 GT","fan":{"mode":"quiet"}}
        preview = admin.handle({"action":"profile.preview","profile":profile})
        assert config.read_bytes() == original
        applied = admin.handle({"action":"profile.apply","profile":profile,"token":preview["token"],"expected":preview["settings_sha256"]})
        assert b'mode="quiet"' in config.read_bytes() and b'fan_control="0"' in config.read_bytes()
        admin.handle({"action":"settings.rollback","backup":applied["backup"],"expected":applied["settings_sha256"]})
        assert config.read_bytes() == original
        pool_profile = {"schema":1,"kind":"ugreen-nas-fan-profile","model":"DXP4800 GT",
                        "fan":{"mode":"custom","cfg_version":"2","job_parity":"floor","job_parity_pct":"65","job_mover":"boost","job_mover_pct":"15"}}
        preview = admin.handle({"action":"profile.preview","profile":pool_profile})
        applied = admin.handle({"action":"profile.apply","profile":pool_profile,"token":preview["token"],"expected":preview["settings_sha256"]})
        saved = admin.handle({"action":"profile.export"})["fan"]
        assert saved["job_parity"] == "floor" and saved["job_parity_pct"] == "65"
        assert saved["job_mover"] == "boost" and saved["job_mover_pct"] == "15"
        admin.handle({"action":"settings.rollback","backup":applied["backup"],"expected":applied["settings_sha256"]})
        assert config.read_bytes() == original
        led_before = admin.handle({"action":"status"})
        led_values = {"mode":"manual","power_color":"171 205 239","power_brightness":"100","power_effect":"breath",
                      "power_on":"1200","power_off":"900","night_enabled":"1","night_start":"22:00","night_end":"07:00",
                      "night_action":"dim","night_brightness":"20","shutdown_blink":"1","shutdown_effect":"breath","shutdown_color":"11 22 33","disk_color_mode":"temperature","fx_name":"","fx_leds":""}
        led = admin.handle({"action":"led.patch","values":led_values,"expected":led_before["led_sha256"]})
        assert all(led["led_settings"][k] == v for k,v in led_values.items())
        assert config.read_bytes() == original
        admin.handle({"action":"led.rollback","backup":led["led_backups"][0],"expected":led["led_sha256"]})
        assert (root / "leds.cfg").read_bytes() == b""
        print("PASS native pool floor/boost profile preservation and graphical LED fields save/rollback; private settings only")
        try:
            admin.handle({"action":"service.start","service":"fan","expected":status["settings_sha256"]})
        except ValueError:
            pass
        else:
            raise AssertionError("disabled service was started")
        print("PASS native admin export, preview/apply/rollback, secret redaction and disabled-service refusal; private settings only")


if __name__ == "__main__":
    main()
