#!/usr/bin/python3
"""Run the native publisher against a loopback-only fixture broker, without devices."""
import hashlib
import json
import os
from pathlib import Path
import select
import socket
import subprocess
import sys
import tempfile
import time


def receive(connection):
    def exact(length):
        data = b""
        while len(data) < length:
            part = connection.recv(length - len(data))
            if not part:
                raise EOFError("publisher disconnected")
            data += part
        return data
    header = exact(1)[0]
    size, multiplier = 0, 1
    for _ in range(4):
        byte = exact(1)[0]
        size += (byte & 127) * multiplier
        if not byte & 128:
            if size > 1024 * 1024:
                raise ValueError("oversize fixture packet")
            return header, exact(size)
        multiplier *= 128
    raise ValueError("invalid MQTT length")


def main():
    if os.geteuid() != 0 or len(sys.argv) not in (3, 4) or (len(sys.argv) == 4 and sys.argv[3] != "--reboot"):
        raise SystemExit("usage (root): test-mqtt.py BINARY SHA256 [--reboot]")
    reboot = len(sys.argv) == 4
    binary = Path(sys.argv[1]).resolve(strict=True)
    assert hashlib.sha256(binary.read_bytes()).hexdigest() == sys.argv[2]
    unit = "ugreen-mqtt-fixture.service"
    loaded = subprocess.check_output(["systemctl", "show", unit, "-p", "LoadState", "--value"], text=True).strip()
    assert loaded == "not-found", "fixture unit already exists"
    with tempfile.TemporaryDirectory(prefix="ugreen-mqtt-fixture.", dir="/run") as tmp, socket.socket() as broker:
        root = Path(tmp)
        broker.bind(("127.0.0.1", 0)); broker.listen(1); broker.settimeout(15)
        config = root / "fan.cfg"
        config.write_text(f'mqtt_enabled="1"\nmqtt_host="127.0.0.1"\nmqtt_port="{broker.getsockname()[1]}"\nmqtt_name="native-fixture"\nmqtt_interval="2"\nmqtt_control="1"\nmqtt_control_updates="1"\nmqtt_control_containers="1"\nfan_control="1"\n')
        config.chmod(0o600)
        args = ["systemd-run", "--unit=" + unit, "-p", "Type=exec", "-p", "ProtectSystem=strict",
                "-p", "ProtectHome=yes", "-p", "PrivateDevices=yes", "-p", "CapabilityBoundingSet=",
                "-p", "NoNewPrivileges=yes", "-p", "IPAddressDeny=any", "-p", "IPAddressAllow=localhost",
                "-p", "ReadWritePaths=/run", "-p", f"BindReadOnlyPaths={root}:/run/ugreen-native-settings",
                str(binary), "fan", "publish"]
        messages = {}
        stopped = False
        subscriptions = 0
        try:
            subprocess.run(args, check=True, timeout=20)
            connection, _ = broker.accept()
            with connection:
                connection.settimeout(5)
                deadline = time.monotonic() + 25
                while time.monotonic() < deadline:
                    if not select.select([connection], [], [], 1)[0]:
                        continue
                    header, data = receive(connection)
                    kind = header >> 4
                    if kind == 1:
                        connection.sendall(b"\x20\x02\x00\x00")
                    elif kind == 3:
                        length = int.from_bytes(data[:2], "big")
                        topic = data[2:2+length].decode()
                        cursor = 2 + length
                        if (header >> 1) & 3:
                            packet_id = data[cursor:cursor+2]; cursor += 2
                            connection.sendall(b"\x40\x02" + packet_id)
                        messages[topic.rsplit("/", 1)[-1]] = data[cursor:].decode()
                        if not stopped and {"state", "updates", "notifications", "availability", "cmd_result"} <= messages.keys():
                            state = json.loads(messages["state"])
                            assert state["platform"] == "truenas" and state["model"] == "DXP4800 GT"
                            assert len(state["fans"]) == 2 and all(f["rpm"] > 0 for f in state["fans"])
                            assert subscriptions == 1
                            result = json.loads(messages["cmd_result"])
                            if reboot:
                                if not result.get("done"): continue
                                assert result["ok"] is True, result
                                print(json.dumps({"result":"PASS", "reboot_request_accepted":True, "command_subscriptions":subscriptions}), flush=True)
                                return
                            assert result["ok"] is False
                            assert messages["updates"] == "[]" and messages["notifications"] == "[]"
                            subprocess.run(["systemctl", "stop", "--no-block", unit], check=True, timeout=5)
                            stopped = True
                        if stopped and messages.get("availability") == "offline":
                            print(json.dumps({"result":"PASS", "platform":state["platform"], "fans":state["fans"],
                                              "unavailable":state["unavailable"], "offline":True, "command_subscriptions":subscriptions}))
                            return
                    elif kind == 8:
                        subscriptions += 1
                        connection.sendall(b"\x90\x03" + data[:2] + b"\x00")
                        topic = b"ugreen-nas/native-fixture/cmd"
                        payload = json.dumps({"cmd":"reboot", "ts":int(time.time()) if reboot else 0, "nonce":"native-reboot-fixture" if reboot else "expired-fixture"}).encode()
                        body = len(topic).to_bytes(2,"big") + topic + payload
                        size = len(body)
                        encoded = bytearray()
                        while True:
                            byte = size % 128; size //= 128
                            encoded.append(byte | (128 if size else 0))
                            if not size: break
                        connection.sendall(b"\x30" + encoded + body)
                    elif kind == 12:
                        connection.sendall(b"\xd0\x00")
                    elif kind == 14:
                        break
                raise AssertionError("publisher lifecycle did not complete; received topics: " + str(list(messages)))
        finally:
            loaded = subprocess.check_output(["systemctl", "show", unit, "-p", "LoadState", "--value"], text=True).strip()
            if loaded != "not-found":
                subprocess.run(["systemctl", "stop", unit], check=False, timeout=20)
                subprocess.run(["systemctl", "reset-failed", unit], check=False, timeout=10)


if __name__ == "__main__":
    main()
