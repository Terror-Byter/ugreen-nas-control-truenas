"""Exercise the native history publisher against RAM-directory fixtures."""
import json
from pathlib import Path
import runpy
import sqlite3
import tempfile
import unittest

read_history = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/passive_history.py"))["read_passive_history"]


class HistoryTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.directory = Path(scratch.name)
        self.base = 600000

    def sample(self, offset=0, cpu=970, case=754, clock=None, **extra):
        at = self.base + offset
        value = {"sample_time": at, "model": "DXP4800 GT", "rpm": {"fan1": cpu, "fan3": case}, **extra}
        (self.directory / "tach.json").write_text(json.dumps(value))
        return read_history(self.directory, at if clock is None else self.base+clock)

    def test_bin_replacement_deduplication_and_gaps(self):
        first = self.sample(1)
        again = self.sample(1, cpu=4000)
        self.assertEqual(first, again)
        self.sample(4, cpu=990)
        oldest = self.sample(3, cpu=123, clock=5)
        self.assertNotIn(123, oldest.get("1h", {}).get("series", [{}])[0].get("rpm", []))
        self.sample(19, cpu=1110)
        fresh = self.sample(185, cpu=1700)
        self.assertEqual(fresh["1h"]["t"], [self.base+i for i in (4, 19, 185)])
        self.assertEqual(fresh["1h"]["series"][0]["rpm"], [990, 1110, 1700])
        self.assertEqual(fresh["24h"]["t"], [self.base+i for i in (19, 185)])
        self.assertEqual(fresh["24h"]["series"][0]["rpm"], [1050, 1700])
        self.assertFalse(fresh["24h"]["running"])
        self.assertEqual(fresh["24h"]["source"], "passive")

    def test_observed_duty_only_and_independent_temperature(self):
        flags = {"firmware_curve": {"fan1": False, "fan3": True}, "duty_percent": {"fan1": 0, "fan3": 100}}
        h = self.sample(cpu=0, control=flags, chip_cpu_celsius=50, board_celsius=40)["1h"]
        self.assertEqual(h["cpu"], [50])
        self.assertEqual(h["case"], [None])
        cpu, case = h["series"]
        self.assertEqual(cpu["rpm"], [0])
        self.assertEqual(cpu["pct"], [0])
        self.assertEqual(case["pct"], [None])
        self.assertEqual(cpu["temp"], [None])
        self.assertEqual(cpu["drv"], [-1])
        self.assertEqual(h["drivers"], [])
        mixed = self.sample(10, chip_cpu_celsius=255)["24h"]
        self.assertEqual(mixed["series"][0]["pct"], [None])
        self.assertEqual(mixed["cpu"], [50])

    def test_rejects_bad_or_stale_snapshots_and_recovers(self):
        self.assertEqual(read_history(self.directory, self.base), {})
        self.sample()
        self.assertTrue(read_history(self.directory, self.base+15))
        self.assertEqual(read_history(self.directory, self.base+16)["1h"]["t"], [self.base])
        for bad in (False, 30001, -1, None, "777"):
            with self.subTest(bad=bad):
                self.assertEqual(self.sample(60, case=bad)["1h"]["t"], [self.base])
        self.assertEqual(self.sample(60, model="Other NAS")["1h"]["t"], [self.base])
        self.assertEqual(self.sample(60, rpm=[])["1h"]["t"], [self.base])
        for text in ('{', '[]', '{"bad":"'+'a'*4096+'"}'):
            (self.directory / "tach.json").write_text(text)
            self.assertEqual(read_history(self.directory, self.base+60)["1h"]["t"], [self.base])
        h = self.sample(120)["1h"]
        self.assertEqual(h["t"], [self.base, self.base+120])

    def test_stopped_sampler_and_clock_rollback(self):
        self.sample()
        self.sample(100)
        (self.directory / "tach.json").unlink()
        expired_hour = read_history(self.directory, self.base+4000)
        self.assertEqual(expired_hour["1h"]["t"], [])
        self.assertEqual(expired_hour["24h"]["t"], [self.base, self.base+100])
        self.assertEqual(read_history(self.directory, self.base+5)["24h"]["t"], [self.base])
        self.assertEqual(read_history(self.directory, self.base+110)["24h"]["t"], [self.base])
        self.assertEqual(read_history(self.directory, self.base+86401)["24h"]["t"], [])

    def test_prunes_expired_data_from_ram_database(self):
        self.sample()
        self.sample(86400-3600)
        h = self.sample(86420)
        self.assertEqual(h["1h"]["t"], [self.base+86420])
        self.assertEqual(h["24h"]["t"], [self.base+82800, self.base+86420])
        db = sqlite3.connect(self.directory / "passive-history.sqlite3")
        self.addCleanup(db.close)
        self.assertEqual(db.execute("select count(*) from observations").fetchone()[0], 2)


if __name__ == "__main__":
    unittest.main()
