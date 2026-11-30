"""Persistent settings preserve unrelated values and reject stale writes."""
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace


module = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/settings.py"))


class SettingsTests(unittest.TestCase):
    def test_original_ui_reset_removes_override_preserves_unrelated_settings(self):
        source=b'cpu_deadband="3"\ncpu_min_run="40"\nmqtt_pass="secret"\n'
        changed=module['merge_config'](source,{'cpu_deadband':'3','cpu_min_run':'45'},True,['cpu_deadband'])
        self.assertNotIn(b'cpu_deadband',changed)
        self.assertIn(b'cpu_min_run="45"',changed)
        self.assertIn(b'mqtt_pass="secret"',changed)
        for invalid in (['mqtt_pass'],['fan_control'],['mode'],['../fan.cfg'],'cpu_deadband'):
            with self.assertRaises(ValueError):module['merge_config'](source,{'min_pct':'25'},True,invalid)

    def test_original_led_reads_have_no_device_or_network_capabilities(self):
        with patch.dict(module['support'], {'command':lambda *a:[]}), patch('subprocess.run',return_value=SimpleNamespace(stdout=b'{"ok":true}')) as run:
            module['led_view'](Path('/release'),Path('/settings'),'0'*64,'status-readonly')
            args=run.call_args.args[0]
            for restriction in ('PrivateDevices=yes','RestrictAddressFamilies=AF_UNIX AF_NETLINK','IPAddressDeny=any','CapabilityBoundingSet=','ProtectSystem=strict'):
                self.assertIn(restriction,args)
            self.assertEqual(args[-2:],['led-ctl','status-readonly'])
            run.reset_mock()
            with self.assertRaises(ValueError):module['led_view'](Path('/release'),Path('/settings'),'0'*64,'on')
            run.assert_not_called()

    def test_identification_has_bounded_lifetime_parent_binding_and_cleanup(self):
        base=['/usr/bin/systemd-run','--unit=ugreen-native-led','/usr/bin/python3','-I','-B','/code/led-service.py','/release/ugreen-nas','0'*64]
        with patch.dict(module['support'],{'command':lambda *a:base.copy()}),patch('subprocess.run',return_value=SimpleNamespace(returncode=0,stdout='LoadState=not-found\nActiveState=inactive\n')) as run:
            self.assertTrue(module['identify_action'](Path('/release'),Path('/settings'),'0'*64,'disk2',True)['running'])
            args=run.call_args.args[0]
            self.assertIn('--unit=ugreen-native-identify-disk2',args)
            self.assertIn('BindsTo=ugreen-native-led.service',args)
            self.assertIn('After=ugreen-native-led.service',args)
            self.assertIn('RuntimeMaxSec=25s',args)
            self.assertIn('ExecStopPost=/release/ugreen-nas led-ctl identify-stop disk2',args)
            self.assertEqual(args[-2:],['--identify','disk2'])
            run.return_value.stdout='LoadState=loaded\nActiveState=active\n'
            with self.assertRaisesRegex(ValueError,'already'):module['identify_action'](Path('/release'),Path('/settings'),'0'*64,'disk2',True)
            run.reset_mock()
            with self.assertRaises(ValueError):module['identify_action'](Path('/release'),Path('/settings'),'0'*64,'disk5',True)
            run.assert_not_called()

    def test_mqtt_test_uses_stdin_and_no_devices_or_capabilities(self):
        request={'host':'broker.local','port':1883,'tls':False,'user':'nas','pass':'fixture-secret'}
        with patch.dict(module['support'],{'command':lambda *a:[]}), patch('subprocess.run',return_value=SimpleNamespace(returncode=0,stdout=b'{"ok":true,"connected":true}')) as run:
            self.assertTrue(module['mqtt_test'](Path('/release'),Path('/settings'),'0'*64,request)['connected'])
            args=run.call_args.args[0]
            self.assertIn('PrivateDevices=yes',args)
            self.assertIn('CapabilityBoundingSet=',args)
            self.assertNotIn('fixture-secret',' '.join(args))
            self.assertIn(b'fixture-secret',run.call_args.kwargs['input'])
            self.assertEqual(args[-3:],['fan','mqtt-test','--stdin'])

    def test_hardware_commands_are_bounded_and_readback_is_honest(self):
        with patch.dict(module["support"], {"command":lambda *a:[]}), patch.object(Path, "read_text", return_value="DXP4800 GT"), patch("subprocess.run") as run:
            run.return_value=SimpleNamespace(returncode=0,stdout=b"model: DXP4800 GT (confirmed)\npower released, reset unreadable\n")
            result=module["hardware_action"](Path('/release'),Path('/settings'),'0'*64,'panel.read')
            self.assertEqual(result['reset'],'unreadable')
            args=run.call_args.args[0]
            self.assertEqual(args[-3:],['/release/ugreen-nas','panel','buttons'])
            self.assertIn('DeviceAllow=/dev/mem r',args)
            self.assertNotIn('--watch',args)
            run.return_value=SimpleNamespace(returncode=0,stdout=b'{"ok":true,"readable":false,"last_set":{"mode":"on","time":123}}')
            result=module["hardware_action"](Path('/release'),Path('/settings'),'0'*64,'power.set','on')
            self.assertFalse(result['readable'])
            self.assertIn('BindPaths=/settings:/run/ugreen-native-settings',run.call_args.args[0])
            self.assertEqual(run.call_args.args[0][-4:],['fan','power-on-ac','set','on'])
            self.assertNotIn('--force',run.call_args.args[0])
            run.reset_mock()
            for action,mode in [('power.set','on; reboot'),('power.set',None),('shell','on')]:
                with self.assertRaises(ValueError): module["hardware_action"](Path('/release'),Path('/settings'),'0'*64,action,mode)
            run.assert_not_called()
            with patch.object(Path,'read_text',return_value='Other model'):
                with self.assertRaisesRegex(ValueError,'model'): module["hardware_action"](Path('/release'),Path('/settings'),'0'*64,'panel.read')

    def test_script_create_edit_conflict_and_backup(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(module["support"], {"protected": lambda path, **kw: path}):
            root = Path(tmp)
            self.assertFalse(module["script_file"](root, "probe")["exists"])
            first = module["script_file"](root, "probe", "#!/bin/sh\necho 42\n", None)
            self.assertEqual((root / "sensors.d/probe").stat().st_mode & 0o777, 0o600)
            self.assertEqual((root / "sensors.d").stat().st_mode & 0o777, 0o700)
            with self.assertRaisesRegex(ValueError, "changed"):
                module["script_file"](root, "probe", "#!/bin/sh\necho 43\n", None)
            second = module["script_file"](root, "probe", "#!/bin/sh\necho 43\n", first["sha256"])
            self.assertEqual((root / "sensors.d" / second["backup"]).read_text(), "#!/bin/sh\necho 42\n")
            self.assertEqual(module["script_file"](root, "probe")["sha256"], second["sha256"])
            for name in ("../probe", "x.sh", "a" * 33, None):
                with self.assertRaises(ValueError): module["script_file"](root, name)
            for content in ("", "#!/bin/sh\n" + "x" * 8192, "#!/bin/sh -c\necho 1", "#!/bin/sh\n\x00"):
                with self.assertRaises(ValueError): module["script_file"](root, "new", content, None)
            self.assertFalse((root / "sensors.d/new").exists())

    def test_script_delete_restore_and_conflicting_backups(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(module["support"], {"protected": lambda path, **kw: path}):
            root = Path(tmp); first = "#!/bin/sh\necho 42\n"; second = "#!/bin/sh\necho 43\n"
            a = module["script_file"](root, "probe", first, None)
            b = module["script_file"](root, "probe", second, a["sha256"])
            backup = module["script_file"](root, "probe")["backups"][0]
            preview = module["script_backup"](root, "probe", backup["name"], backup["sha256"])
            self.assertEqual(preview["content"], first)
            self.assertEqual(preview["bytes"], len(first.encode()))
            self.assertEqual((root / "sensors.d/probe").read_text(), second)
            with self.assertRaises(ValueError): module["script_backup"](root, "other", backup["name"], backup["sha256"])
            with self.assertRaises(ValueError): module["script_backup"](root, "probe", backup["name"], "stale")
            for filename, digest in (("../probe", backup["sha256"]), (backup["name"], "stale")):
                with self.assertRaises(ValueError): module["script_change"](root, "probe", b["sha256"], "restore", filename, digest)
            with self.assertRaises(ValueError): module["script_change"](root, "probe", a["sha256"], "delete")
            restored = module["script_change"](root, "probe", b["sha256"], "restore", backup["name"], backup["sha256"])
            self.assertEqual(restored["content"], first)
            deleted = module["script_change"](root, "probe", restored["sha256"], "delete")
            self.assertFalse(deleted["exists"])
            recover = deleted["backups"][0]
            restored = module["script_change"](root, "probe", None, "restore", recover["name"], recover["sha256"])
            self.assertEqual(restored["content"], first)
            self.assertTrue(any((root / "sensors.d" / row["name"]).read_text() == second for row in restored["backups"]))

    def test_retention_review_confirmation_and_stale_plan(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(module["support"], {"protected": lambda path, **kw: path}):
            root=Path(tmp); digest=None
            for i in range(5): digest=module["script_file"](root,"probe",f"#!/bin/sh\necho {i}\n",digest)["sha256"]
            original=(root/"sensors.d/probe").read_bytes()
            plan=module["script_retention"](root,"probe",2)
            self.assertEqual(plan["total"],4); self.assertEqual(len(plan["remove"]),2)
            with self.assertRaisesRegex(ValueError,"confirm"): module["script_retention"](root,"probe",2,plan["token"],False)
            self.assertEqual(len(module["script_backups"](root,"probe")),4)
            module["script_file"](root,"probe","#!/bin/sh\necho 9\n",digest)
            with self.assertRaisesRegex(ValueError,"changed"): module["script_retention"](root,"probe",2,plan["token"],True)
            current=(root/"sensors.d/probe").read_bytes()
            plan=module["script_retention"](root,"probe",2)
            result=module["script_retention"](root,"probe",2,plan["token"],True)
            self.assertEqual(result,{"removed":3,"retained":2})
            self.assertEqual((root/"sensors.d/probe").read_bytes(),current)
            self.assertEqual(len(module["script_backups"](root,"probe")),2)
            for count in (0,101,True,"2",None):
                with self.assertRaises(ValueError): module["script_retention"](root,"probe",count)

    def test_sensor_listing_is_device_free_and_bounded(self):
        with patch.dict(module["support"], {"command": lambda *args: []}), patch.object(module["subprocess"], "run", return_value=SimpleNamespace(stdout=b'{"ok":true,"options":[]}')) as run:
            module["input_choices"](Path('/release'), Path('/settings'), '0'*64)
            args = run.call_args.args[0]
            self.assertEqual(args[-3:], ['/release/ugreen-nas', 'fan', 'inputs'])
            for prop in ['PrivateDevices=yes', 'ProtectSystem=strict', 'PrivateNetwork=yes', 'CapabilityBoundingSet=', 'RuntimeMaxSec=10s', 'BindReadOnlyPaths=/settings:/run/ugreen-native-settings']:
                self.assertIn(prop, args)
            self.assertEqual(run.call_args.kwargs['timeout'], 15)

    def test_input_test_is_bounded_and_preserves_rate_limit_state(self):
        with patch.dict(module["support"], {"command": lambda *args: []}), patch.object(module["subprocess"], "run", return_value=SimpleNamespace(stdout=b'{"ok":true,"usable":true,"reading":42}')) as run:
            result = module["input_test"](Path('/release'), Path('/settings'), '0'*64, 'script:probe')
            self.assertEqual(result['reading'],42)
            args = run.call_args.args[0]
            self.assertEqual(args[-4:], ['/release/ugreen-nas','fan','input-test','script:probe'])
            for prop in ['PrivateDevices=yes','PrivateNetwork=yes','ProtectSystem=strict','CapabilityBoundingSet=', 'RuntimeMaxSec=10s','RuntimeDirectoryPreserve=yes']:
                self.assertIn(prop,args)
            self.assertEqual(run.call_args.kwargs['timeout'],15)
            for spec in [None, '', 'x'*1025, 'cpu\n']:
                with self.assertRaises(ValueError): module['input_test'](Path('/release'),Path('/settings'),'0'*64,spec)
            self.assertEqual(run.call_count,1)
        with patch.dict(module["support"], {"command": lambda *args: []}), patch.object(module["subprocess"], "run", return_value=SimpleNamespace(stdout=b'{"ok":false,"error":"rate limited"}')):
            with self.assertRaisesRegex(ValueError,'rate limited'): module['input_test'](Path('/release'),Path('/settings'),'0'*64,'script:probe')

    def test_profile_preserves_private_settings(self):
        original = b'# comment\nfan_control="0"\nmqtt_pass="private secret"\nmode="quiet"\nmode="standard"\n'
        data = module["merge_config"](original, {"mode":"custom", "cpu_curve":"40:30,80:100"}, True)
        self.assertIn(b'fan_control="0"', data)
        self.assertIn(b'mqtt_pass="private secret"', data)
        self.assertIn(b'# comment', data)
        self.assertIn(b'cfg_version="2"', data)
        self.assertEqual(data.count(b'mode='), 1)
        for values in ({"fan_control":"1"}, {"mqtt_host":"bad"}, {"mode":'custom"\nfan_control="1'}, {"bad key":"value"}, {}):
            with self.assertRaises(ValueError):
                module["merge_config"](original, values, False)

    def test_atomic_apply_backup_and_stale_rejection(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            path = directory / "fan.cfg"
            original = b'fan_control="0"\n'
            path.write_bytes(original)
            expected = module["sha"](original)
            result = module["commit"](directory, expected, original)
            self.assertFalse(result["changed"])
            updated = original + b'mode="quiet"\n'
            result = module["commit"](directory, expected, updated)
            self.assertEqual(Path(result["backup"]).read_bytes(), original)
            self.assertEqual(path.read_bytes(), updated)
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            with self.assertRaises(ValueError):
                module["commit"](directory, expected, b"stale")
            self.assertEqual(path.read_bytes(), updated)
            rollback = module["commit"](directory, result["settings_sha256"], original)
            self.assertEqual(path.read_bytes(), original)
            self.assertEqual(Path(rollback["backup"]).read_bytes(), updated)


if __name__ == "__main__":
    unittest.main()
