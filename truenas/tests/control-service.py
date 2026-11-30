"""Control lifecycle planning and protected-path validation, without hardware."""
import hashlib
import os
from pathlib import Path
import runpy
import stat
import tempfile
import unittest
from unittest.mock import patch

module = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/control-service.py"))
protected = module["protected"]
command = module["command"]
start = module["start"]
unit_description = module["unit_description"]


class ControlServiceTests(unittest.TestCase):
    def test_protected_paths(self):
        def info(mode, uid=0):
            fields = [mode, 0, 0, 1, uid, 0, 0, 0, 0, 0]
            return os.stat_result(fields)

        good = info(stat.S_IFDIR | 0o700)
        with patch.object(Path, "lstat", return_value=good), patch.object(Path, "stat", return_value=good):
            self.assertEqual(protected("/mnt/private", directory=True), Path("/mnt/private"))
            for bad in ("relative", "/mnt/a:b", "/mnt/a%u", "/mnt/a b", "/mnt/../root"):
                with self.assertRaises(ValueError):
                    protected(bad, directory=True)
        for bad in (info(stat.S_IFLNK | 0o700), info(stat.S_IFDIR | 0o777), info(stat.S_IFDIR | 0o700, 1000)):
            with patch.object(Path, "lstat", return_value=bad):
                with self.assertRaises(ValueError):
                    protected("/mnt/private", directory=True)
        # A safe leaf beneath an unsafe parent is also rejected.
        with patch.object(Path, "lstat", side_effect=[good, info(stat.S_IFDIR | 0o777)]):
            with self.assertRaises(ValueError):
                protected("/mnt/private", directory=True)


    def test_restart_of_retained_inactive_unit(self):
        args = ["/usr/bin/systemd-run", "--unit=ugreen-native-led", "--property", "WorkingDirectory=/mnt/release",
                "--property", "BindReadOnlyPaths=/mnt/settings:/run/ugreen-native-settings",
                "/usr/bin/python3", "-I", "-B", "/mnt/admin/led-service.py", "/mnt/release/ugreen-nas", "digest"]
        args.insert(2, "--description=" + unit_description(args))
        state = {"LoadState":"loaded", "ActiveState":"inactive", "Transient":"yes",
                 "Description":unit_description(args), "FragmentPath":"/run/systemd/transient/ugreen-native-led.service",
                 "RuntimeMaxUSec":"infinity", "Type":"exec", "WorkingDirectory":"/mnt/release",
                 "BindReadOnlyPaths":"/mnt/settings:/run/ugreen-native-settings:rbind",
                 "ExecStart":"{ path=/usr/bin/python3 ; argv[]=/usr/bin/python3 -I -B /mnt/admin/led-service.py /mnt/release/ugreen-nas digest ; ignore_errors=no ; }"}
        def shown(values): return "\n".join(k+"="+v for k,v in values.items())
        with patch("subprocess.check_output", return_value=shown(state)), patch("subprocess.run") as run:
            start(args)
            run.assert_called_once_with(["systemctl","start","ugreen-native-led.service"], check=True, timeout=30)
        with patch("subprocess.check_output", return_value="LoadState=not-found\n"), patch("subprocess.run") as run:
            start(args)
            run.assert_called_once_with(args, check=True, timeout=30)
        for changed in ({"ActiveState":"failed"}, {"ActiveState":"active"}, {"Description":"foreign"},
                        {"Transient":"no"}, {"RuntimeMaxUSec":"25s"}, {"Type":"oneshot"},
                        {"FragmentPath":"/etc/systemd/system/ugreen-native-led.service"},
                        {"WorkingDirectory":"/mnt/old-release"}, {"BindReadOnlyPaths":"/mnt/old-settings:/run/ugreen-native-settings:rbind"},
                        {"ExecStart":state["ExecStart"].replace("/mnt/release/ugreen-nas","/mnt/old-release/ugreen-nas")}):
            with self.subTest(changed=changed), patch("subprocess.check_output", return_value=shown(dict(state,**changed))), patch("subprocess.run") as run:
                with self.assertRaises(ValueError): start(args)
                run.assert_not_called()
        modified = args + ["unexpected"]
        with patch("subprocess.check_output") as query, patch("subprocess.run") as run:
            with self.assertRaises(ValueError): start(modified)
            query.assert_not_called(); run.assert_not_called()


    def test_boot_recovery_only_resets_exact_managed_sigkill(self):
        args = ["/usr/bin/systemd-run", "--unit=ugreen-native-control", "--property", "WorkingDirectory=/mnt/release",
                "--property", "BindReadOnlyPaths=/mnt/settings:/run/ugreen-native-settings",
                "/mnt/release/ugreen-nas", "fan", "daemon"]
        args.insert(2, "--description=" + unit_description(args))
        state = dict(LoadState="loaded", ActiveState="failed", Transient="yes",
                     Description=unit_description(args), FragmentPath="/run/systemd/transient/ugreen-native-control.service",
                     RuntimeMaxUSec="infinity", Type="exec", WorkingDirectory="/mnt/release",
                     BindReadOnlyPaths="/mnt/settings:/run/ugreen-native-settings",
                     ExecStart="{ argv[]=/mnt/release/ugreen-nas fan daemon ; }", Result="signal", ExecMainCode="2", ExecMainStatus="9")
        def shown(values):
            return "\n".join(k+"="+v for k,v in values.items())
        with patch("subprocess.check_output", side_effect=[shown(state),shown(dict(state,ActiveState="inactive"))]), patch("subprocess.run") as run:
            start(args,boot_recovery=True)
            self.assertEqual([c.args[0] for c in run.call_args_list],
                             [["systemctl","reset-failed","ugreen-native-control.service"],
                              ["systemctl","start","ugreen-native-control.service"]])
        for changes in (dict(Result="oom-kill"), dict(ExecMainStatus="15"), dict(Description="other"), dict(ActiveState="active")):
            with self.subTest(changes=changes), patch("subprocess.check_output", return_value=shown(dict(state,**changes))), patch("subprocess.run") as run:
                with self.assertRaises(ValueError):
                    start(args,boot_recovery=True)
                run.assert_not_called()

    def test_plan_and_digest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            release, settings = root / "release", root / "settings"
            release.mkdir(); settings.mkdir()
            binary = release / "ugreen-nas"
            binary.write_bytes(b"fake executable")
            config = settings / "fan.cfg"
            config.write_text('fan_control="0"\n')
            config.chmod(0o600)
            digest = hashlib.sha256(binary.read_bytes()).hexdigest()
            # Filesystem ownership is tested separately; no commands are run here.
            with patch.dict(command.__globals__, {"protected": lambda path, **kwargs: Path(path)}):
                args = command(release, settings, digest)
                self.assertEqual(args[-3:], [str(binary), "fan", "daemon"])
                self.assertTrue(any(p.startswith("ExecStopPost=/usr/bin/python3") and "finish-control.py" in p and str(binary) in p and digest in p for p in args))
                self.assertIn("Restart=no", args)
                self.assertIn("DevicePolicy=closed", args)
                self.assertIn("CapabilityBoundingSet=CAP_SYS_RAWIO", args)
                self.assertIn(f"BindReadOnlyPaths={settings}:/run/ugreen-native-settings", args)
                self.assertFalse(any("fan.cfg:" in arg for arg in args), "file bind would hide atomic config replacements")
                (settings / "leds.cfg").write_text('mode="manual"\n')
                with patch.object(Path, "glob", side_effect=lambda pattern, **kwargs: iter([Path("/sys/devices/platform/AMDI0010:00/i2c-1")]) if pattern == "i2c-*" else iter([])):
                    led = command(release, settings, digest, "led")
                self.assertIn("DeviceAllow=/dev/i2c-1 rw", led)
                self.assertFalse(any(p.startswith("ExecStopPost=") or p == "PrivateNetwork=yes" for p in led))
                self.assertIn("led-service.py", " ".join(led))
                button = command(release, settings, digest, "button")
                self.assertEqual(button[-2:], ["panel", "power-action"])
                self.assertIn("DeviceAllow=/dev/mem r", button)
                self.assertNotIn("DeviceAllow=/dev/port rw", button)
                mqtt = command(release, settings, digest, "mqtt")
                self.assertEqual(mqtt[-1], "publish")
                self.assertIn("PrivateDevices=yes", mqtt)
                self.assertIn("CapabilityBoundingSet=", mqtt)
                self.assertFalse(any(p.startswith("ExecStopPost=") or p == "PrivateNetwork=yes" for p in mqtt))
                with self.assertRaises(ValueError):
                    command(release, settings, "0" * 64)
                with self.assertRaises(ValueError):
                    command(release, settings, "bad")
                config.chmod(0o644)
                with self.assertRaises(ValueError):
                    command(release, settings, digest)


if __name__ == "__main__":
    unittest.main()
