"""Bounded GT case-fan test. Run within a systemd unit with fan restore in ExecStopPost."""
import json
import os
import subprocess
import time
from pathlib import Path


def sample():
    return json.loads(subprocess.check_output(["./gt-tach"], timeout=5))


def snapshot(stage, data):
    print(json.dumps({"stage": stage, "rpm": data["rpm"], "control": data["control"]}), flush=True)


def test_curve(missing_cpu):
    state_path = Path("/run/ugreen-nas-control.json")
    if state_path.exists():
        raise RuntimeError("another daemon state is present")
    daemon = subprocess.Popen(["./ugreen-nas", "fan", "daemon"])
    try:
        deadline = time.monotonic() + 12
        last_tick = None
        while time.monotonic() < deadline:
            if daemon.poll() is not None:
                raise RuntimeError("daemon exited during test")
            if state_path.exists():
                state = json.loads(state_path.read_text())
                if last_tick is not None and state["time"] != last_tick:
                    reading = sample()
                    flags = reading["control"]
                    if state["mode"] != "custom" or flags["firmware_curve"] != {"fan1": False, "fan3": False} or flags["watchdog_armed"]:
                        raise RuntimeError(f"unexpected curve state {state}, {flags}")
                    targets = state["targets"]
                    if missing_cpu:
                        if state["cpu_temp"] is not None or state["failsafe"] != "cpu_unreadable" or targets != {"fan1": 100, "fan3": 100}:
                            raise RuntimeError(f"missing CPU failsafe did not engage: {state}")
                    elif state["cpu_temp"] is None or state["case_from"] != "nvme" or state["failsafe"]:
                        raise RuntimeError(f"expected CPU and NVMe curve inputs: {state}")
                    if not all(80 <= targets[ch] <= 100 and abs(flags["duty_percent"][ch] - targets[ch]) <= 1 for ch in ("fan1", "fan3")):
                        last_tick = state["time"]  # The next tick may have landed between reads.
                        continue
                    print(json.dumps({"daemon": state, "controller": flags}), flush=True)
                    return
                last_tick = state["time"]
            time.sleep(0.2)
        raise RuntimeError("no matching controller readback in time")
    finally:
        if daemon.poll() is None:
            daemon.terminate()
            daemon.wait(timeout=7)


def main():
    if not os.environ.get("INVOCATION_ID") or not os.environ.get("GT_TEST_STATE"):
        raise RuntimeError("requires a supervised test unit and a private firmware snapshot")
    if Path("/run/ugreen-nas-control.bios").exists():
        raise RuntimeError("test requires a fresh firmware snapshot")
    before = sample()
    flags = before["control"]
    if flags["watchdog_armed"] or flags["firmware_curve"] != {"fan1": True, "fan3": True}:
        raise RuntimeError("requires both firmware curves and an idle watchdog")
    snapshot("firmware", before)
    Path(os.environ["GT_TEST_STATE"], "started").touch(exist_ok=False)
    mode = os.environ.get("GT_TEST_MODE")
    if mode in ("--test-curve", "--test-missing-cpu"):
        test_curve(mode == "--test-missing-cpu")
        restored = sample()
        snapshot("daemon handback", restored)
        if restored["control"] != before["control"]:
            raise RuntimeError("daemon handback did not verify")
        return
    try:
        subprocess.run(["./ugreen-nas", "fan", "set", "fan3", "100"], check=True, timeout=6)
        time.sleep(4)
        manual = sample()
        snapshot("case fan at full duty", manual)
        flags = manual["control"]
        if flags["firmware_curve"] != {"fan1": True, "fan3": False} or flags["duty_percent"]["fan3"] != 100 or flags["watchdog_armed"]:
            raise RuntimeError("unexpected controller readback")
        if mode == "--test-interruption":
            os._exit(77)  # Skip the process cleanup to exercise systemd's independent handback.
    finally:
        subprocess.run(["./ugreen-nas", "fan", "restore"], check=True, timeout=6)
    restored = sample()
    snapshot("handback", restored)
    if restored["control"] != before["control"]:
        raise RuntimeError("firmware handback did not verify")


if __name__ == "__main__":
    main()
