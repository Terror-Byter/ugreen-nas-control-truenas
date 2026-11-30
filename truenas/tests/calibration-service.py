"""Calibration lifecycle boundaries, restoration and persistence without hardware."""
import hashlib
import json
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace

m = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'native/calibration-service.py'))
g = m['finish'].__globals__


class CalibrationTests(unittest.TestCase):
    def test_plan_is_bounded_and_ordered(self):
        with patch.dict(m['support'], {'command': lambda *a: []}):
            args = m['command']('/mnt/release', '/mnt/settings', '0' * 64)
        for expected in ('RuntimeMaxSec=10min', 'TimeoutStopSec=25s', 'BindsTo=ugreen-native-control.service',
                         'After=ugreen-native-control.service', 'BindReadOnlyPaths=/mnt/settings/fan.cfg:/run/ugreen-native-settings/fan.cfg',
                         'BindPaths=/run/ugreen-native-calibration:/run/ugreen-native-settings'):
            self.assertIn(expected, args)
        self.assertEqual(args[-2:], ['fan', 'calibrate'])
        self.assertNotIn('Restart=always', args)

    def test_complete_table_validation(self):
        table = {'time': 1, 'fans': {'fan1': [[20, 600], [100, 3000]], 'fan3': [[20, 300], [100, 1500]]}}
        self.assertEqual(m['validate_table'](table), table)
        for rows in ([[20, 600]], [[20, 600], [20, 800]], [[20, 600], [10, 300]], [[-1, 1], [100, 3]], [[True, 1], [100, 3]]):
            with self.assertRaises(ValueError):
                m['validate_table']({'time': 1, 'fans': {'fan1': rows}})

    def test_finish_persists_only_success_and_restores_bios(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); settings = root/'settings'; settings.mkdir(); runtime = root/'runtime'; runtime.mkdir()
            (settings/'fan.cfg').write_text('mode="bios"\n')
            binary=root/'ugreen-nas';binary.write_bytes(b'pinned');digest=hashlib.sha256(b'pinned').hexdigest()
            previous=b'{"previous":true}';(settings/'fan_rpm.json').write_bytes(previous)
            table={'time': 1, 'fans': {'fan1': [[20, 600], [100, 3000]]}}
            (runtime/'fan_rpm.json').write_text(json.dumps(table))
            progress=root/'progress';progress.write_text('{"state":"done"}')
            pause=root/'pause';pause.touch()
            with patch.dict(g, {'RUNTIME':runtime, 'PROGRESS':progress, 'PAUSE':pause}), patch.dict(m['support'], {'protected':lambda p, **k: Path(p)}), patch('subprocess.run', return_value=SimpleNamespace(returncode=0)) as run:
                with patch.dict('os.environ', {'SERVICE_RESULT':'signal'}):
                    m['finish'](settings,binary,digest)
                self.assertFalse(pause.exists())
                self.assertEqual((settings/'fan_rpm.json').read_bytes(), previous)
                self.assertTrue(any(call.args[0] == [str(binary),'fan','restore'] for call in run.call_args_list))
                with patch.dict('os.environ', {'SERVICE_RESULT':'success'}):
                    m['finish'](settings,binary,digest)
                self.assertEqual(json.loads((settings/'fan_rpm.json').read_text()),table)
                self.assertEqual(next(settings.glob('fan_rpm.json.backup-*')).read_bytes(),previous)

    def test_custom_completion_hands_back_to_active_daemon(self):
        for daemon_active in (True, False):
            with self.subTest(daemon_active=daemon_active), tempfile.TemporaryDirectory() as tmp:
                root=Path(tmp); settings=root/'settings';settings.mkdir();runtime=root/'runtime';runtime.mkdir()
                (settings/'fan.cfg').write_text('mode="custom"\n')
                binary=root/'ugreen-nas';binary.write_bytes(b'pinned');digest=hashlib.sha256(b'pinned').hexdigest()
                previous=b'{"previous":true}';(settings/'fan_rpm.json').write_bytes(previous)
                table={'time': 2, 'fans': {'fan1': [[20, 600], [100, 3000]], 'fan3': [[20, 300], [100, 1500]]}}
                (runtime/'fan_rpm.json').write_text(json.dumps(table))
                progress=root/'progress';progress.write_text('{"state":"done"}')
                pause=root/'pause';pause.touch()
                def command(args, **kwargs):
                    return SimpleNamespace(returncode=0 if args[0]!='systemctl' or daemon_active else 3)
                with patch.dict(g, {'RUNTIME':runtime,'PROGRESS':progress,'PAUSE':pause}), patch.dict(m['support'], {'protected':lambda p, **k: Path(p)}), patch('subprocess.run',side_effect=command) as run, patch.dict('os.environ', {'SERVICE_RESULT':'success'}):
                    m['finish'](settings,binary,digest)
                self.assertFalse(pause.exists())
                restores=[call for call in run.call_args_list if call.args[0]==[str(binary),'fan','restore']]
                self.assertEqual(len(restores),0 if daemon_active else 1)
                self.assertEqual(json.loads((settings/'fan_rpm.json').read_text()),table)
                self.assertEqual(next(settings.glob('fan_rpm.json.backup-*')).read_bytes(),previous)

    def test_start_requires_active_daemon(self):
        with patch.dict(m['support'], {'command':lambda *a: []}), patch.dict(g, {'active':lambda: False}), patch('subprocess.run',return_value=SimpleNamespace(returncode=3)) as run:
            with self.assertRaisesRegex(ValueError, 'opted-in'):
                m['start']('/mnt/release','/mnt/settings','0'*64)
            self.assertEqual(run.call_count,1)

    def test_cancel_rejects_foreign_unit(self):
        with patch.dict(m['support'], {'command':lambda *a: []}), patch.dict(g, {'active':lambda: True}), patch('subprocess.check_output',return_value='foreign'), patch('subprocess.run') as run:
            with self.assertRaisesRegex(ValueError,'does not match'):
                m['cancel']('/mnt/release','/mnt/settings','0'*64)
            run.assert_not_called()

if __name__ == '__main__': unittest.main()
