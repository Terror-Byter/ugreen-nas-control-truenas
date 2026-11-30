#!/usr/bin/env python3
"""Read the six GT LED registers through the kernel driver for a hardware test."""
import json
import os
import tempfile
import time
import subprocess
import sys
from pathlib import Path

CHANNELS = ("power", "netdev", "disk1", "disk2", "disk3", "disk4")


def read_register(bus, register, mode, *args):
    output = subprocess.check_output(
        ["i2cget", "-y", bus, "0x3a", hex(register), mode, *args], text=True, timeout=3
    )
    return [int(word, 16) for word in output.split()]


def read_panel():
    if Path("/sys/class/dmi/id/product_name").read_text().strip() != "DXP4800 GT":
        raise ValueError("unsupported model")
    adapters = [
        p for p in Path("/sys/bus/i2c/devices").glob("i2c-[0-9]*")
        if p.resolve().parent.name == "AMDI0010:00"
        and (p / "name").read_text().strip() == "Synopsys DesignWare I2C adapter"
    ]
    if len(adapters) != 1:
        raise ValueError("expected one native GT panel adapter")
    bus = adapters[0].name.split("-")[1]
    if read_register(bus, 0x5A, "w") != [0xC5B2]:
        raise ValueError("unexpected panel signature")
    leds = {}
    for offset, name in enumerate(CHANNELS):
        b = bytes(read_register(bus, 0x81 + offset, "i", "11"))
        if len(b) != 11 or sum(b[:9]) == 0 or sum(b[:9]) != int.from_bytes(b[9:], "big") or b[0] > 3:
            raise ValueError(f"invalid status for {name}")
        leds[name] = {"mode": ("off", "on", "blink", "breath")[b[0]],
                      "brightness": b[1], "rgb": list(b[2:5])}
    return {"model": "DXP4800 GT", "adapter": adapters[0].name, "signature": "0xc5b2", "leds": leds}


if __name__ == "__main__":
    try:
        sample = read_panel()
        sample["sample_time"] = int(time.time())
        if sys.argv[1:] == ["--publish"]:
            directory = Path("/run/ugreen-nas-monitor")
            with tempfile.NamedTemporaryFile(mode="w", dir=directory, delete=False) as out:
                try:
                    json.dump(sample, out)
                    out.flush()
                    os.fchmod(out.fileno(), 0o644)
                    os.replace(out.name, directory / "panel.json")
                finally:
                    Path(out.name).unlink(missing_ok=True)
        elif not sys.argv[1:]:
            print(json.dumps(sample, indent=2))
        else:
            sys.exit("usage: test-led-readback.py [--publish]")
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
