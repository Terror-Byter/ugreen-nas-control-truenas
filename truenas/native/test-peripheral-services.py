#!/usr/bin/python3
"""Exercise LED/button unit contracts with fake executables and no devices."""
import hashlib
import json
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import time


def wait(predicate):
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if predicate(): return
        time.sleep(0.2)
    raise AssertionError('fixture deadline')


def main():
    bundle, workspace = Path(sys.argv[1]), sys.argv[2]
    command = runpy.run_path(str(bundle / 'control-service.py'))['command']
    with tempfile.TemporaryDirectory(prefix='peripheral-fixture.',dir=workspace) as tmp, tempfile.TemporaryDirectory(prefix='peripheral-events.',dir='/run') as runtime:
        root = Path(tmp); settings=root/'settings'; release=root/'release'
        settings.mkdir(mode=0o700); release.mkdir(mode=0o700)
        (settings/'fan.cfg').write_text('fan_control="0"\n'); (settings/'fan.cfg').chmod(0o600)
        led=settings/'leds.cfg'; led.write_text('mode="status"\nfx_name="rainbow"\nfx_leds="power"\n'); led.chmod(0o600)
        events=Path(runtime)/'events'
        binary=release/'ugreen-nas'
        binary.write_text('''#!/usr/bin/python3
import json,sys,time
from pathlib import Path
with open('''+repr(str(events))+''', 'a') as f: f.write(json.dumps(sys.argv[1:])+'\\n')
if sys.argv[1:]==['panel','power-action']:
    while True:time.sleep(1)
''')
        binary.chmod(0o500); digest=hashlib.sha256(binary.read_bytes()).hexdigest()
        def calls():
            return [json.loads(x) for x in events.read_text().splitlines()] if events.exists() else []
        for service in ('led','button'):
            unit='ugreen-'+service+'-fixture.service'
            assert subprocess.check_output(['systemctl','show',unit,'-p','LoadState','--value'],text=True).strip()=='not-found'
            args=command(release,settings,digest,service); args[1]='--unit='+unit
            args=[('DeviceAllow=' if a.startswith('DeviceAllow=') else 'CapabilityBoundingSet=' if a.startswith('CapabilityBoundingSet=') else a) for a in args]
            try:
                subprocess.run(args,check=True,timeout=30)
                if service=='led':
                    wait(lambda:['led-ctl','schedule','--force'] in calls())
                    assert ['led-ctl','daemon','start'] in calls() and ['led-ctl','fx','start'] in calls()
                    replacement=settings/'new'; replacement.write_text('mode="manual"\n'); replacement.chmod(0o600); replacement.replace(led)
                    wait(lambda:calls().count(['led-ctl','schedule','--force'])>=2)
                    assert calls().count(['led-ctl','daemon','start'])==1
                else:wait(lambda:['panel','power-action'] in calls())
                subprocess.run(['systemctl','stop',unit],check=True,timeout=30)
                assert subprocess.check_output(['systemctl','show',unit,'-p','ActiveState','--value'],text=True).strip()=='inactive'
            finally:
                subprocess.run(['systemctl','stop',unit],check=False,timeout=30)
                subprocess.run(['systemctl','reset-failed',unit],check=False,timeout=10,capture_output=True)
        # Stop the whole cgroup while the supervisor is waiting for schedule --force.
        binary.write_text(binary.read_text()+"\nif sys.argv[1:]==['led-ctl','schedule','--force']: time.sleep(10)\n")
        digest=hashlib.sha256(binary.read_bytes()).hexdigest()
        events.unlink(); led.write_text('mode="status"\n')
        unit='ugreen-led-stop-fixture.service'
        assert subprocess.check_output(['systemctl','show',unit,'-p','LoadState','--value'],text=True).strip()=='not-found'
        args=command(release,settings,digest,'led'); args[1]='--unit='+unit
        args=[('DeviceAllow=' if a.startswith('DeviceAllow=') else 'CapabilityBoundingSet=' if a.startswith('CapabilityBoundingSet=') else a) for a in args]
        try:
            subprocess.run(args,check=True,timeout=30)
            wait(lambda:['led-ctl','schedule','--force'] in calls())
            subprocess.run(['systemctl','stop',unit],check=True,timeout=30)
            assert subprocess.check_output(['systemctl','show',unit,'-p','ActiveState','--value'],text=True).strip()=='inactive'
            assert calls().count(['led-ctl','daemon','start'])==1
            assert calls()[-2:]==[['led-ctl','fx','stop'],['led-ctl','daemon','stop']]
        finally:
            subprocess.run(['systemctl','stop',unit],check=False,timeout=30)
            subprocess.run(['systemctl','reset-failed',unit],check=False,timeout=10,capture_output=True)
        print('PASS native LED mode/effect/schedule, atomic reload, button invocation, stop during reconciliation and cleanup; fake executables, no hardware devices')


if __name__=='__main__':main()
