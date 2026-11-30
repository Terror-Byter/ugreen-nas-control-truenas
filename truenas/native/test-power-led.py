#!/usr/bin/env python3
"""Briefly dim a steady GT power indicator and verify restoration on the native bus."""
import json
import subprocess
import sys
import time
from pathlib import Path


def test_power(binary):
    if Path("/sys/class/dmi/id/product_name").read_text().strip() != "DXP4800 GT":
        raise ValueError("unsupported model")
    buses = list(Path("/sys/devices/platform/AMDI0010:00").glob("i2c-[0-9]*"))
    if len(buses) != 1 or (buses[0] / "name").read_text().strip() != "Synopsys DesignWare I2C adapter":
        raise ValueError("expected the native GT panel adapter")
    bus = buses[0].name
    signature = subprocess.check_output(["flock", "-w", "2", "/run/ugreen-led-i2c.lock",
        "i2cget", "-y", bus.split("-")[1], "0x3a", "0x5a", "w"], text=True, timeout=5)
    if signature.strip().lower() != "0xc5b2":
        raise ValueError("unexpected controller signature")
    cli = [str(Path(binary).resolve(strict=True)), "led-i2c", "--bus", "/dev/" + bus]

    def read():
        return json.loads(subprocess.check_output([*cli, "get", "power"], timeout=8))

    def set_level(value):
        subprocess.run([*cli, "set", "power", "brightness", str(value)], check=True, timeout=8)

    before = read()
    time.sleep(0.3)
    if before != read() or before["mode"] != "on" or before["brightness"] < 32:
        raise ValueError("power indicator must be steadily lit")
    dimmed = {**before, "brightness": before["brightness"] // 2}
    try:
        set_level(dimmed["brightness"])
        time.sleep(1)
        if read() != dimmed:
            raise ValueError("power LED readback did not match dimmed state")
    finally:
        set_level(before["brightness"])
        if read() != before:
            raise RuntimeError("power LED restoration did not match initial state")
    print(json.dumps({"before": before, "dimmed": dimmed, "restored": before}))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: test-power-led.py PATH_TO_UGREEN_NAS")
    test_power(sys.argv[1])
