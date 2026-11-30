import enum
import hashlib
import tempfile
from pathlib import Path
import runpy
import sys
import types
import unittest
from unittest.mock import patch

base=types.ModuleType('middlewared.alert.base')
base.Alert=base.AlertClass=base.ThreadedAlertSource=type('Stub',(),{})
base.AlertCategory=enum.Enum('Category','HARDWARE')
base.AlertLevel=enum.Enum('Level','CRITICAL WARNING')
with patch.dict(sys.modules,{'middlewared.alert.base':base}):
    faults=runpy.run_path(str(Path(__file__).resolve().parents[1]/'native/ugreen_alerts.py'))['faults']
shutdown_module=runpy.run_path(str(Path(__file__).resolve().parents[1]/'native/shutdown-led.py'))
shutdown=shutdown_module['shutting_down']

class NativeAlerts(unittest.TestCase):
    def test_optins_stalls_recovery_and_stale_data(self):
        self.assertEqual(faults({}, {}, {},100),[])
        active={'control':'active'}; config={'fan_control':'1'}
        self.assertEqual(faults(config,active,{'time':100},100),[])
        self.assertEqual(faults(config,active,{'time':100,'stalled':['fan1'],'unapplied':'hot'},100)[0][1],'stall:fan1')
        for stamp in (0,101,None):
            self.assertEqual(faults(config,active,{'time':stamp},100)[0][1],'fan:stale')
        self.assertEqual(faults({'fan_control':'1','stall_notify':'0'},active,{'time':100,'stalled':['fan1']},100),[])
        self.assertTrue(faults(config,{}, {},100)[0][0])
        self.assertFalse(faults({'mqtt_enabled':'1'},{}, {},100)[0][0])
    def test_hook_optin_digest_and_call(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); config=root/'leds.cfg'; binary=root/'cli'; binary.write_bytes(b'fixture')
            hook=shutdown_module['run']; digest=hashlib.sha256(b'fixture').hexdigest()
            with patch.dict(hook.__globals__,{'Path':lambda _:root}), patch('subprocess.check_output',return_value='1 reboot.target start waiting'), patch('subprocess.run') as call:
                hook(binary,digest); call.assert_not_called()
                config.write_text('shutdown_blink="0"\n');hook(binary,digest);call.assert_not_called()
                config.write_text('shutdown_blink="1"\n')
                hook(binary,digest);call.assert_not_called()
                (root/'fan.cfg').write_text('preserve_led_shutdown="0"\n')
                with self.assertRaises(ValueError):hook(binary,'0'*64)
                call.assert_not_called();hook(binary,digest)
                self.assertEqual(call.call_args.args[0],[str(binary),'led-ctl','shutdown'])

    def test_host_shutdown_only(self):
        self.assertTrue(shutdown('12 reboot.target start waiting'))
        self.assertFalse(shutdown('12 ugreen-native-led.service stop running'))
        self.assertFalse(shutdown('12 shutdown.target stop waiting'))

if __name__=='__main__':unittest.main()
