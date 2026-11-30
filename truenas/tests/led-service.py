"""Native LED lifecycle uses upstream mode/effect/schedule commands."""
from pathlib import Path
import runpy
import unittest
from unittest.mock import patch
import hashlib
import signal
import subprocess
module = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'native/led-service.py'))


class LEDServiceTests(unittest.TestCase):
    def setUp(self):
        mocked = patch.dict(module['run'].__globals__, {'host_shutting_down': lambda: False})
        mocked.start()
        self.addCleanup(mocked.stop)

    def test_stop_during_reconcile_cleans_up_without_restarting_or_failure(self):
        for interrupted in (True, False):
            calls=[]; handlers={}
            def invoke(args, **kwargs):
                calls.append(args[-2:])
                if len(calls)==1:
                    handlers[signal.SIGTERM]()
                    if interrupted: raise subprocess.CalledProcessError(-signal.SIGTERM,args)
            with patch.object(Path,'read_bytes',return_value=b'mode="status"'), patch('signal.signal',side_effect=lambda sig,fn:handlers.__setitem__(sig,fn)), patch('subprocess.run',side_effect=invoke):
                module['run'](Path('/binary'),hashlib.sha256(b'mode="status"').hexdigest())
            self.assertEqual(calls,[['fx','stop'],['fx','stop'],['daemon','stop']])

    def test_polling_reconciles_new_snapshots_without_restarting_for_identical_bytes(self):
        executable = b'fixture binary'
        manual = b'mode="manual"'
        status_with_effect = b'mode="status"\nfx_name="rainbow"'
        handlers = {}
        calls_per_poll = []
        pending = []
        binary = Path('fixture-led')
        config_reads = iter((manual, bytes(bytearray(manual)), status_with_effect))

        def read_bytes(path):
            return executable if path == binary else next(config_reads)

        def invoke(args, **kwargs):
            pending.append(tuple(args[2:]))

        def wait(event, seconds):
            self.assertEqual(seconds, 1)
            calls_per_poll.append(pending[:])
            pending.clear()
            if len(calls_per_poll) == 3:
                handlers[signal.SIGTERM]()
            return event.is_set()

        with patch.object(Path, 'read_bytes', autospec=True, side_effect=read_bytes), \
                patch('signal.signal', side_effect=lambda sig, fn: handlers.__setitem__(sig, fn)), \
                patch('subprocess.run', side_effect=invoke), \
                patch('threading.Event.wait', autospec=True, side_effect=wait):
            module['run'](binary, hashlib.sha256(executable).hexdigest())

        self.assertEqual(calls_per_poll, [
            [('fx', 'stop'), ('daemon', 'stop'), ('apply',), ('schedule', '--force')],
            [],
            [('fx', 'stop'), ('daemon', 'stop'), ('apply',), ('daemon', 'start'),
             ('fx', 'start'), ('schedule', '--force')],
        ])
        self.assertEqual(pending, [('fx', 'stop'), ('daemon', 'stop')])

    def test_faster_config_polls_keep_periodic_schedule_at_one_minute(self):
        binary = Path('fixture-led')
        data = b'mode="manual"'
        handlers, calls, waits = {}, [], []

        def wait(event, seconds):
            waits.append(seconds)
            if len(waits) == 61:
                handlers[signal.SIGTERM]()
            return event.is_set()

        def invoke(args, **kwargs):
            calls.append((len(waits), tuple(args[2:])))

        with patch.object(Path, 'read_bytes', return_value=data), \
                patch('signal.signal', side_effect=lambda sig, fn: handlers.__setitem__(sig, fn)), \
                patch('subprocess.run', side_effect=invoke), patch('time.monotonic', side_effect=lambda: sum(waits)), \
                patch('threading.Event.wait', autospec=True, side_effect=wait):
            module['run'](binary, hashlib.sha256(data).hexdigest())

        self.assertEqual(waits, [1] * 61)
        self.assertEqual(calls, [
            (0, ('fx', 'stop')), (0, ('daemon', 'stop')), (0, ('apply',)),
            (0, ('schedule', '--force')), (60, ('schedule',)),
            (61, ('fx', 'stop')), (61, ('daemon', 'stop')),
        ])

    def test_schedule_uses_elapsed_time_when_config_reads_are_slow(self):
        binary = Path('fixture-led')
        data = b'mode="manual"'
        now = 0.0
        handlers, schedule_times = {}, []

        def read_bytes(path):
            nonlocal now
            if path != binary:
                now += 0.25
            return data

        def wait(event, seconds):
            nonlocal now
            now += seconds
            if now >= 64:
                handlers[signal.SIGTERM]()
            return event.is_set()

        def invoke(args, **kwargs):
            if args[2] == 'schedule':
                schedule_times.append(now)

        with patch.object(Path, 'read_bytes', autospec=True, side_effect=read_bytes), \
                patch('signal.signal', side_effect=lambda sig, fn: handlers.__setitem__(sig, fn)), \
                patch('subprocess.run', side_effect=invoke), patch('time.monotonic', side_effect=lambda: now), \
                patch('threading.Event.wait', autospec=True, side_effect=wait):
            module['run'](binary, hashlib.sha256(data).hexdigest())

        self.assertEqual(schedule_times, [0.25, 60.25])

    def test_unexpected_failure_remains_a_failure(self):
        calls=[]
        def invoke(args, **kwargs):
            calls.append(args)
            if len(calls)==1: raise subprocess.CalledProcessError(1,args)
        with patch.object(Path,'read_bytes',return_value=b''), patch('signal.signal'), patch('subprocess.run',side_effect=invoke):
            with self.assertRaises(subprocess.CalledProcessError): module['run'](Path('/binary'),hashlib.sha256(b'').hexdigest())
        self.assertEqual(len(calls),3)

    def test_identify_restores_after_completion_interruption_and_failure(self):
        for failure in (None,1,-signal.SIGTERM):
            calls=[]; handlers={}
            def invoke(args,**kwargs):
                calls.append(args[2:])
                if len(calls)==1 and failure:
                    if failure==-signal.SIGTERM: handlers[signal.SIGTERM]()
                    raise subprocess.CalledProcessError(failure,args)
            with patch.object(Path,'read_bytes',return_value=b''), patch('signal.signal',side_effect=lambda sig,fn:handlers.__setitem__(sig,fn)), patch('subprocess.run',side_effect=invoke), patch('threading.Event.wait'):
                if failure==1:
                    with self.assertRaises(subprocess.CalledProcessError): module['identify'](Path('/binary'),hashlib.sha256(b'').hexdigest(),'disk2')
                else: module['identify'](Path('/binary'),hashlib.sha256(b'').hexdigest(),'disk2')
            self.assertEqual(calls,[['identify','disk2','15'],['identify-stop','disk2']])
        with self.assertRaises(ValueError): module['identify'](Path('/binary'),'0'*64,'disk5')

    def test_shutdown_test_always_restores_power(self):
        for failure in (None,1,-signal.SIGTERM):
            calls=[];handlers={}
            def invoke(args,**kwargs):
                calls.append(args[2:])
                if len(calls)==1 and failure:
                    if failure==-signal.SIGTERM:handlers[signal.SIGTERM]()
                    raise subprocess.CalledProcessError(failure,args)
            with patch.object(Path,'read_bytes',return_value=b''), patch('signal.signal',side_effect=lambda sig,fn:handlers.__setitem__(sig,fn)), patch('subprocess.run',side_effect=invoke), patch('threading.Event.wait'):
                if failure==1:
                    with self.assertRaises(subprocess.CalledProcessError):module['shutdown_test'](Path('/binary'),hashlib.sha256(b'').hexdigest())
                else:module['shutdown_test'](Path('/binary'),hashlib.sha256(b'').hexdigest())
            self.assertEqual(calls,[['shutdown','--test'],['power-restore']])

    def test_modes_effects_and_schedule(self):
        calls = []
        module['reconcile'](lambda *args: calls.append(args), {'mode':'status','fx_name':'rainbow','fx_leds':'power'})
        self.assertEqual(calls, [('fx','stop'),('daemon','stop'),('apply',),('daemon','start'),('fx','start'),('schedule','--force')])
        calls.clear()
        module['reconcile'](lambda *args: calls.append(args), {'mode':'manual'})
        self.assertNotIn(('daemon','start'), calls)
        self.assertNotIn(('fx','start'), calls)
        self.assertEqual(calls[-1], ('schedule','--force'))


if __name__ == '__main__': unittest.main()
