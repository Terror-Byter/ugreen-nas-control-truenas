"""Boot-setting ownership, native-only cleanup, and shutdown policy."""
import contextlib
import copy
import hashlib
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
module = runpy.run_path(str(root/'native/host-integration.py'))
manager = runpy.run_path(str(root/'release/manager.py'))
led = runpy.run_path(str(root/'native/led-service.py'))
host = module['locked_cleanup'].__globals__


class HostIntegration(unittest.TestCase):
    def test_alert_render_uses_selected_pool_without_modifying_release(self):
        src = root/'native'/'ugreen_alerts.py'
        original = src.read_bytes()
        render = module['alert_module_bytes']
        legacy = Path('/mnt/services/ugreen-native/settings')
        custom = Path('/mnt/test-pool/Apps/UgreenNASControl/native/settings')
        self.assertEqual(render(src.parent, legacy), original)
        rendered = render(src.parent, custom)
        self.assertNotEqual(hashlib.sha256(rendered).digest(), hashlib.sha256(original).digest())
        self.assertIn(b"ALERT_SETTINGS = Path('/mnt/test-pool/Apps/UgreenNASControl/native/settings')", rendered)
        self.assertEqual(src.read_bytes(), original)
        compile(rendered, 'ugreen_alerts.py', 'exec')
        for unsafe in ('/tmp/native/settings','/mnt/test-pool/../native/settings',
                       '/mnt/test-pool/settings','/mnt/test-pool/bad name/settings'):
            with self.subTest(unsafe=unsafe), self.assertRaisesRegex(ValueError, 'settings path'):
                render(src.parent, Path(unsafe))

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        self.release = base/'release-abc'/'native'
        self.admin = self.release.parent/'admin'
        self.settings = base/'settings'
        for path in (self.release, self.admin, self.settings):
            path.mkdir(parents=True)
        names = ('gt-tach','ugreen-nas','start-telemetry.sh','start-panel.sh','start-inventory.sh','read-inventory.py','passive_history.py','panel.py')
        meta = {'files': {f'native/{name}': hashlib.sha256(name.encode()).hexdigest() for name in names}}
        meta['files']['admin/bootstrap.py'] = 'a'*64
        for path, prefix in ((self.release,'native/'),(self.admin,'admin/')):
            (path/'manifest.json').write_text(json.dumps({key.split('/')[1]: value for key,value in meta['files'].items() if key.startswith(prefix)}))
        with patch.dict(manager['startup'].__globals__, BASE=base):
            commands = manager['startup'](self.release.parent, meta)
        self.tasks = [{'id':i+1,'comment':comment,'command':commands[str(i)],'type':'COMMAND','when':'POSTINIT','enabled':True,'timeout':90}
                      for i,comment in enumerate(manager['COMMENTS'])]
        self.tasks.append({'id':99,'comment':'Unrelated init task','command':'echo leave-it','type':'COMMAND','when':'POSTINIT'})
        self.ops = []
        def api(method, *args):
            if method == 'initshutdownscript.query':
                return copy.deepcopy(self.tasks)
            self.ops.append((method,*args))
            assert method == 'initshutdownscript.delete'
            self.tasks = [task for task in self.tasks if task['id'] != args[0]]
        def cmd(*args, **kwargs):
            if args[0] == 'findmnt':
                return '/'
            if args[:2] == ('systemctl','list-jobs'):
                return ''
            self.ops.append(args)
            if args[:2] == ('systemctl','show'):
                return 'inactive'
            assert args[:2] == ('systemctl','stop')
            return ''
        patches = patch.dict(host, {'middleware':api,'host_command':cmd,'cleanup_context':lambda *a:None,'RUNTIME':base/'overlay',
                                    'verify_owned_unit':lambda name,*a:name == 'ugreen-native-admin.service'})
        patches.start()
        self.addCleanup(patches.stop)
        self.args = self.admin,self.release,self.settings,'d'*64

    def test_signed_task_plan_and_native_only_removal(self):
        (self.settings/'fan.cfg').write_text('fan_control="1"\n')
        (self.settings/'leds.cfg').write_text('fx_name="rainbow"\n')
        tasks, token = module['active_host_cleanup'](*self.args)
        self.assertEqual([row['id'] for row in tasks], [1,2,3,4])
        module['locked_cleanup'](*self.args, token)
        self.assertEqual([row['id'] for row in self.tasks], [99])
        self.assertEqual((self.settings/'fan.cfg').read_text(), 'fan_control="1"\n')
        self.assertEqual((self.settings/'leds.cfg').read_text(), 'fx_name="rainbow"\n')
        self.assertEqual(self.ops[0], ('systemctl','stop','ugreen-native-admin.service'))
        self.assertFalse(any('docker' in op or any('app.' in x for x in op if isinstance(x,str)) for op in self.ops))

    def test_cleanup_and_release_manager_contend_for_same_host_lock(self):
        apply_lock = manager['exclusive_host_operation']
        cleanup_lock = module['exclusive_host_operation']
        self.assertEqual(apply_lock.__wrapped__.__globals__['HOST_LOCK'],
                         cleanup_lock.__wrapped__.__globals__['HOST_LOCK'])
        path = self.settings.parent/'host.lock'
        api = self.settings.parent/'api'
        api.mkdir()
        real_fstat = os.fstat

        def root_owned(fd):
            value = real_fstat(fd)
            return SimpleNamespace(st_uid=0, st_mode=value.st_mode, st_nlink=value.st_nlink)

        _, token = module['active_host_cleanup'](*self.args)
        with patch.dict(apply_lock.__wrapped__.__globals__, HOST_LOCK=path, protected=lambda _: None), \
                patch.dict(host, HOST_LOCK=path, protect_lock_parent=lambda _: None), \
                patch('os.fstat', side_effect=root_owned):
            with apply_lock():
                with self.assertRaisesRegex(RuntimeError, 'another native host operation'):
                    module['clean_host'](*self.args, token)
                self.assertEqual(self.ops, [])
                self.assertFalse((self.settings/'.settings.lock').exists())
                receipt = api/'cleanup-status.json'
                self.assertFalse(receipt.exists())
                module['cleanup_receipt'](self.settings, 'queued')
                with patch.dict(host, QUEUED_LOCK_WAIT=0), self.assertRaisesRegex(RuntimeError, 'another native host operation'):
                    module['clean_host'](*self.args, token, queued=True)
                self.assertEqual(json.loads(receipt.read_text()), {'state':'failed'})
                self.assertEqual(self.ops, [])
            module['clean_host'](*self.args, token, queued=True)

        self.assertEqual([row['id'] for row in self.tasks], [99])
        self.assertEqual(json.loads(receipt.read_text()), {'state':'complete'})

    def test_rejected_duplicate_queue_leaves_first_receipt_alone(self):
        api = self.settings.parent/'api'
        api.mkdir()
        receipt = api/'cleanup-status.json'
        _, token = module['active_host_cleanup'](*self.args)
        def systemd(args, **kwargs):
            self.assertIn('cleanup-queued',args)
            self.assertIn('--unit=ugreen-native-host-cleanup',args)
            self.assertFalse(receipt.exists())
        with patch.dict(host, exclusive_host_operation=contextlib.nullcontext):
            with patch('subprocess.run',side_effect=systemd):
                self.assertEqual(module['queue_cleanup'](*self.args, token), {'state':'queued'})
            with patch('subprocess.run',side_effect=subprocess.CalledProcessError(1,['systemd-run'])):
                with self.assertRaises(subprocess.CalledProcessError):
                    module['queue_cleanup'](*self.args, token)
        self.assertEqual(json.loads(receipt.read_text()), {'state':'queued'})

    def test_modified_task_or_changed_settings_block_mutation(self):
        _, token = module['active_host_cleanup'](*self.args)
        (self.settings/'fan.cfg').write_text('new profile')
        with self.assertRaisesRegex(ValueError,'settings changed'):
            module['locked_cleanup'](*self.args, token)
        self.tasks[0]['command'] += ' ; foreign command'
        with self.assertRaisesRegex(ValueError,'differs'):
            module['active_host_cleanup'](*self.args)
        self.assertEqual(self.ops, [])

    def test_led_shutdown_stops_using_cgroup_without_manual_reset(self):
        binary = self.release/'ugreen-nas'
        binary.write_bytes(b'fixture')
        config = self.settings/'leds.cfg'
        config.write_text('mode="manual"\n')
        run = led['run']
        for shutdown in (False, True):
            calls=[]; stop=threading.Event()
            def controller(args, **kwargs):
                calls.append(args[2:])
                self.assertEqual(kwargs['env']['UGREEN_LED_SUPERVISED_EXIT'], '1')
                if args[-1] == '--force':
                    stop.set()
            with patch.dict(run.__globals__, {'Path':lambda _:config, 'host_shutting_down':lambda:shutdown}), patch('threading.Event', return_value=stop), patch('signal.signal'), patch('subprocess.run', side_effect=controller):
                run(binary, hashlib.sha256(b'fixture').hexdigest())
            common = [['fx','stop'],['daemon','stop'],['apply'],['schedule','--force']]
            self.assertEqual(calls,common if shutdown else common+[['fx','stop'],['daemon','stop']])

    def test_shutdown_probe(self):
        for result, wanted in [('1 reboot.target start waiting',True),('1 ugreen-native-led.service stop running',False)]:
            with patch('subprocess.check_output', return_value=result):
                self.assertEqual(led['host_shutting_down'](),wanted)
        with patch('subprocess.check_output',side_effect=subprocess.TimeoutExpired('systemctl',3)):
            self.assertTrue(led['host_shutting_down']())


if __name__ == '__main__':
    unittest.main()
