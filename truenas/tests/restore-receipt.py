"""A restart receipt is written only after the pinned restore succeeds."""
import hashlib
from pathlib import Path
import runpy
import subprocess
import tempfile
import unittest
from unittest.mock import patch

restore = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/finish-control.py"))["restore"]


class ReceiptTests(unittest.TestCase):
    def test_verified_success_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            binary = root / "ugreen-nas"
            binary.write_bytes(b"fixture")
            digest = hashlib.sha256(binary.read_bytes()).hexdigest()
            baseline = root / "ugreen-nas-control.bios"
            baseline.write_bytes(b"baseline")
            receipt = root / "ugreen-native-restored"
            with patch("subprocess.run") as run:
                with self.assertRaises(ValueError): restore(binary, "0" * 64, root)
                run.assert_not_called()
            with patch("subprocess.run", side_effect=subprocess.CalledProcessError(1, "restore")):
                with self.assertRaises(subprocess.CalledProcessError): restore(binary, digest, root)
                self.assertFalse(receipt.exists())
            with patch("subprocess.run"):
                restore(binary, digest, root)
            self.assertEqual(receipt.read_text(), hashlib.sha256(baseline.read_bytes()).hexdigest())
            self.assertEqual(receipt.stat().st_mode & 0o777, 0o600)


if __name__ == "__main__":
    unittest.main()
