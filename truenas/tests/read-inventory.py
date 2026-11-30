"""Exercise the publisher without Linux devices, middleware, or an active fan daemon."""
import json
from pathlib import Path
import runpy
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

publisher = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/read-inventory.py"))


class InventoryTests(unittest.TestCase):
    def test_pci_path_and_namespace_sizes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            endpoint = root / "0000:00:01.6" / "0000:0c:00.0"
            ctrl = endpoint / "nvme" / "nvme0"
            ctrl.mkdir(parents=True)
            (root / "nvme0").symlink_to(ctrl)
            (ctrl / "device").symlink_to(endpoint)
            (ctrl / "model").write_text("Fixture SSD\n")
            for name, size in [("nvme0n2", "invalid"), ("nvme0n11", "8"), ("nvme0n1", "4"), ("nvme0n1p1", "1")]:
                (ctrl / name).mkdir()
                (ctrl / name / "size").write_text(size)
            source = {"id":"nvme0","pci":"0000:0c:00.0","model":"Fixture SSD"}
            describe = publisher["nvme_topology"]
            self.assertEqual(describe(source, root), {
                "pci_path": ["0000:00:01.6", "0000:0c:00.0"],
                "namespaces": [{"id":"nvme0n1","size_bytes":2048}, {"id":"nvme0n2","size_bytes":None},
                               {"id":"nvme0n11","size_bytes":4096}]
            })
            for changed in [{"id":"../nvme0"}, {"pci":"0000:0b:00.0"}, {"model":"New drive"}]:
                self.assertEqual(describe({**source, **changed}, root), {})
            (ctrl / "device").unlink()
            self.assertEqual(describe(source, root), {})

    def test_snapshot(self):
        now = int(time.time())
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "ugreen-nas-control.json").write_text(json.dumps({
                "time": now, "mode": "custom", "conflict": ["Controller A"], "unapplied": "cpu_hot",
                "cpu_temp": 47, "quiet_active": True, "cap": 42, "job": "parity",
                "inputs_missing": ["script:secret", "disk_avg:secret", "gpu", "gpu", None, "unknown:secret"],
                "private": "secret"
            }))
            (root / "ugreen-native-settings").mkdir()
            (root / "ugreen-native-settings" / "fan.cfg").write_text('cpu_crit="88"\nprivate="secret"')
            (root / "ugreen-nas-control.watchdog.json").write_text(json.dumps({"time": now-60,"state":"armed"}))

            def answer(args, timeout):
                self.assertEqual(args[:2], ["fixture-cli", "fan"])
                if args[2] == "hardware":
                    result = {"model":"DXP4800 GT","memory":None,"nvme":None,"net":[],
                              "bays":[{"bay":1,"present":True,"device":"sda","id":"secret"}]}
                elif args[2] == "info":
                    result = {"model":"DXP4800 GT","cpu":"fixture CPU","private":"secret"}
                elif args[2:] == ["profile", "export"]:
                    raise subprocess.TimeoutExpired(args,timeout)
                elif args[2] == "conflicts":
                    result = [None, {"name":"other fan controller","kind":"daemon","controls":["fan","secret"],"detail":"secret"}]
                elif args[2:] == ["history","1h"]:
                    raise subprocess.TimeoutExpired(args,timeout)
                else:
                    self.assertEqual(args[2:], ["history","24h"])
                    result = {"ok":True,"running":False}
                return json.dumps(result).encode()

            with patch("subprocess.check_output", side_effect=answer):
                publisher["read_pass"]("fixture-cli",root,root)
            (root / "fan_rpm.json").write_text(json.dumps({"fans":{"fan1":[[25,900],[120,999],[40,"bad"]],"fan2":[[0,0]]}}))
            self.assertEqual(publisher["calibration"](root / "fan_rpm.json"), {})
            for rows, accepted in [([[25,900],[40,1200]], True), ([[40,1200],[25,900]], False),
                                   ([[25,900],[25,1000]], False), ([[25,900],[40,800]], True)]:
                (root / "fan_rpm.json").write_text(json.dumps({"fans":{"fan1":rows}}))
                self.assertEqual(publisher["calibration"](root / "fan_rpm.json"), {"fan1":rows} if accepted else {})
            raw = (root/"inventory.json").read_text()
            data = json.loads(raw)
            self.assertNotIn("secret",raw)
            self.assertIsNone(data["watchdog"])
            self.assertEqual(data["daemon"]["mode"],"custom")
            self.assertEqual(data["daemon"]["conflict"], ["Controller A"])
            self.assertEqual(data["daemon"]["unapplied"], "cpu_hot")
            self.assertEqual(data["daemon"]["cpu_temp"], 47)
            self.assertIs(data["daemon"]["quiet_active"], True)
            self.assertEqual(data["daemon"]["cap"], 42)
            self.assertEqual(data["daemon"]["job"], "parity")
            self.assertEqual(data["daemon"]["missing_sources"], ["script", "disk_avg", "gpu"])
            self.assertEqual(data["profile"],{"cpu_crit":"88"})
            self.assertEqual(data["conflicts"],["other fan controller"])
            self.assertEqual(data["conflict_details"], [{"name":"other fan controller","kind":"daemon","controls":["fan"]}])
            self.assertIsNone(json.loads((root/"history-1h.json").read_text())["data"])
            self.assertFalse(json.loads((root/"history-24h.json").read_text())["data"]["running"])

    def test_history_uses_passive_only_for_confirmed_stop(self):
        now = int(time.time())
        daemon_history = {"ok": True, "running": True, "range": "1h", "t": [now]}
        hour = daemon_history
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "tach.json").write_text(json.dumps({
                "model": "DXP4800 GT", "sample_time": now, "rpm": {"fan1": 940, "fan3": 710}
            }))

            def answer(args, timeout):
                if args[2] in ("hardware", "info"):
                    value = {"model": "DXP4800 GT"}
                elif args[2] == "conflicts":
                    value = []
                elif args[3] == "1h":
                    value = hour
                else:
                    value = {"ok": True, "running": False}
                return json.dumps(value).encode()

            with patch("subprocess.check_output", side_effect=answer):
                publisher["read_pass"]("fixture-cli", root, root)
                read = lambda span: json.loads((root / f"history-{span}.json").read_text())["data"]
                self.assertEqual(read("1h"), daemon_history)
                self.assertEqual(read("24h")["source"], "passive")
                self.assertEqual(read("24h")["series"][0]["rpm"], [940])
                hour = None
                publisher["read_pass"]("fixture-cli", root, root)
                self.assertIsNone(read("1h"))


if __name__ == "__main__":
    unittest.main()
