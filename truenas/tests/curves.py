"""Use the upstream profile export format to check the GT monitor's public projection."""
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

read_pass = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'native/read-inventory.py'))['read_pass']


class CurveTests(unittest.TestCase):
    def test_present_and_missing_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'ugreen-native-settings').mkdir()
            config = root / 'ugreen-native-settings' / 'fan.cfg'
            config.write_text('cfg_version="2"\nmode="quiet"\ncpu_input="script:private_name"\n')
            fan = {"mode":"quiet", "cpu_curve":"50:15,65:25", "case_curve":"35:20,40:25",
                   "cpu_input":"script:private_name", "fan.fan3.curve":"35:20,40:25",
                   "case_min_run":"20", "fan.fan3.min_run":"38", "fan.fan3.input":"nic:private_iface",
                   "fan.fan3.on_missing":"hold", "ignore_drives":"private_disk"}
            exported = {"schema":1,"kind":"ugreen-nas-fan-profile","model":"DXP4800 GT","fan":fan}
            def answer(args, timeout):
                commands = {('hardware',):{'model':'DXP4800 GT'}, ('info',):{'model':'DXP4800 GT'}, ('conflicts',):[],
                            ('profile','export'):exported, ('history','1h'):None, ('history','24h'):None}
                return json.dumps(commands[tuple(args[2:])]).encode()
            with patch('subprocess.check_output',side_effect=answer) as cli:
                read_pass('fixture-cli', root, root)
                raw = (root / 'inventory.json').read_text()
                self.assertNotIn('private',raw)
                p = json.loads(raw)['profile']
                self.assertEqual(p['resolved_mode'],'quiet')
                self.assertEqual(p['resolved_fan1_curve'],fan['cpu_curve'])
                self.assertEqual(p['resolved_fan1_input'],'script')
                self.assertEqual(p['resolved_fan3_input'],'nic')
                self.assertEqual(p['resolved_fan3_min_run'],'38')
                self.assertEqual(p['resolved_fan3_on_missing'],'hold')
                fan['mode']='bios'
                read_pass('fixture-cli', root, root)
                p = json.loads((root / 'inventory.json').read_text())['profile']
                self.assertEqual(p['resolved_mode'],'bios')
                self.assertNotIn('resolved_fan1_curve',p)
                config.unlink()
                cli.reset_mock()
                read_pass('fixture-cli',root,root)
                self.assertFalse(any(c.args[0][2:]==['profile','export'] for c in cli.call_args_list))
                self.assertEqual(json.loads((root / 'inventory.json').read_text())['profile'],{})


if __name__ == '__main__':
    unittest.main()
