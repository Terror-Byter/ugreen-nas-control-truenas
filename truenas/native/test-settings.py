#!/usr/bin/python3
"""Exercise profile preview/apply/rollback using private fixture settings only."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile


def main():
    if os.geteuid() != 0 or len(sys.argv) != 4:
        raise SystemExit("usage (root): test-settings.py RELEASE SHA256 ROOT_OWNED_WORKSPACE")
    script = Path(__file__).with_name("settings.py")
    with tempfile.TemporaryDirectory(prefix="settings-fixture.", dir=sys.argv[3]) as tmp:
        root = Path(tmp)
        settings = root / "settings"
        settings.mkdir(mode=0o700)
        config = settings / "fan.cfg"
        original = b'fan_control="0"\nmqtt_pass="fixture-secret"\nmode="bios"\n'
        config.write_bytes(original); config.chmod(0o600)
        profile = root / "profile.json"
        profile.write_text(json.dumps({"schema":1, "kind":"ugreen-nas-fan-profile", "model":"DXP4800 GT",
                                       "fan":{"mode":"quiet", "cpu_curve":"40:30,80:100"}}))
        profile.chmod(0o600)
        def run(action, file, *extra, succeeds=True):
            args = ["/usr/bin/python3", "-I", "-B", str(script), action, sys.argv[1], str(settings), sys.argv[2], str(file), *extra]
            result = subprocess.run(args, capture_output=True, timeout=45)
            if not succeeds:
                assert result.returncode != 0
                return
            if result.returncode:
                raise RuntimeError(result.stderr.decode())
            return json.loads(result.stdout)
        preview = run("preview", profile)
        assert config.read_bytes() == original
        run("apply", profile, "--token", "wrong", "--expected-sha256", preview["settings_sha256"], succeeds=False)
        assert config.read_bytes() == original
        applied = run("apply", profile, "--token", preview["token"], "--expected-sha256", preview["settings_sha256"])
        updated = config.read_bytes()
        assert b'fan_control="0"' in updated and b'mqtt_pass="fixture-secret"' in updated and b'mode="quiet"' in updated
        assert Path(applied["backup"]).read_bytes() == original
        run("apply", profile, "--token", preview["token"], "--expected-sha256", preview["settings_sha256"], succeeds=False)
        assert config.read_bytes() == updated
        rolled = run("rollback", applied["backup"], "--expected-sha256", applied["settings_sha256"])
        assert config.read_bytes() == original and Path(rolled["backup"]).read_bytes() == updated
        print("PASS native CLI preview, token rejection, atomic apply, private-setting preservation, stale-write rejection and rollback; fixture settings only")


if __name__ == "__main__":
    main()
