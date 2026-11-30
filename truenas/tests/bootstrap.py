"""Exercise the boot command assembly and independent service failure handling."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

main=runpy.run_path(str(Path(__file__).resolve().parents[1]/'native/bootstrap.py'))['main']


class BootstrapTests(unittest.TestCase):
    def test_status_launch_and_independent_services(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp); settings=root/'settings';settings.mkdir();(root/'api').mkdir()
            (settings/'fan.cfg').write_bytes(b'fixture')
            names=['bootstrap.py','admin.py','settings.py','control-service.py','calibration-service.py','finish-control.py','led-service.py','led-settings.py','native-status.py','disk-temperatures.py','host-integration.py','shutdown-led.py','ugreen_alerts.py']
            for name in names:(root/name).write_bytes(b'fixture')
            (root/'manifest.json').write_text(json.dumps({name:hashlib.sha256(b'fixture').hexdigest() for name in names}))
            started=[]; commands=[]
            class Admin:
                def __init__(self,*args):pass
                def start(self,service):
                    started.append(service)
                    if service=='fan':raise ValueError('fixture failure')
            def run(args,**kwargs):
                commands.append(args)
                return subprocess.CompletedProcess(args,1 if args[0]=='systemctl' else 0)
            module={'install_shutdown':lambda *args:None,'install_and_schedule_alerts':lambda *args:None,'support':{'protected':lambda *a,**kw:None,'command':lambda *a:None},'values':lambda _: {'fan_control':'1','mqtt_enabled':'1'},'Admin':Admin,'ENABLE_KEYS':{'fan':'fan_control','mqtt':'mqtt_enabled'}}
            with patch.dict(main.__globals__,{'__file__':str(root/'bootstrap.py')}), patch.object(sys,'argv',['bootstrap',str(root),str(settings),'0'*64]), patch('runpy.run_path',return_value=module), patch('subprocess.run',side_effect=run), patch('os.chown'), patch.object(Path,'mkdir'):
                with self.assertRaisesRegex(RuntimeError,'fan'): main()
                self.assertEqual(started,['fan','mqtt'])
                started.clear();sys.argv += ['--start-services'];main()
            self.assertEqual(started,[])
            status=next(c for c in commands if '--unit=ugreen-native-status' in c)
            self.assertEqual(status[-1],str((root/'native-status.py').resolve()))
            self.assertIn('PrivateDevices=yes',status)
            self.assertIn('CapabilityBoundingSet=',status)


    def test_fan_health_only_retries_exact_boot_kill(self):
        verify = main.__globals__['verify_boot_fan']
        def state(active, result, code, status):
            return f'ActiveState={active}\nResult={result}\nExecMainCode={code}\nExecMainStatus={status}\n'
        partial = state('deactivating','signal',2,9)
        killed = state('failed','signal',2,9)
        active = state('active','success',0,0)
        for sequence, retries, failure in (
            ([active], 0, False), ([partial, killed, active], 1, False),
            ([killed, killed], 1, True), ([state('failed','exit-code',1,1)], 0, True),
        ):
            with self.subTest(sequence=sequence), patch('time.sleep'), patch('subprocess.check_output',side_effect=sequence), patch('subprocess.run') as run:
                if failure:
                    with self.assertRaisesRegex(RuntimeError, 'remain active'):
                        verify(Path('/fixture'), 'release', 'settings', 'digest')
                else:
                    verify(Path('/fixture'), 'release', 'settings', 'digest')
                self.assertEqual(run.call_count, retries)
                if retries:
                    self.assertEqual(run.call_args.args[0][-1], '--recover-boot-kill')


if __name__=='__main__':unittest.main()
