#!/usr/bin/python3
"""Native systemd integration with a fake executable and no hardware devices."""
import hashlib,json,runpy,subprocess,tempfile,time,sys
from pathlib import Path
from unittest.mock import patch
code=Path(sys.argv[1]);base=Path(sys.argv[2]);module=runpy.run_path(str(code/'settings.py'));real_run=subprocess.run
with tempfile.TemporaryDirectory(prefix='identify-fixture.',dir=base) as tmp:
 root=Path(tmp); release=root/'release';settings=root/'settings'
 release.mkdir(mode=0o700);settings.mkdir(mode=0o700)
 for name in ('fan.cfg','leds.cfg'):(settings/name).write_text('mode="status"\n');(settings/name).chmod(0o600)
 events=Path('/run/ugreen-identify-fixture-events');events.unlink(missing_ok=True)
 binary=release/'ugreen-nas';binary.write_text('#!/usr/bin/python3\nimport sys,json\nwith open('+repr(str(events))+',"a") as f: f.write(json.dumps(sys.argv[1:])+"\\n")\n');binary.chmod(0o500)
 digest=hashlib.sha256(binary.read_bytes()).hexdigest()
 def isolated(args,**kwargs):
  args=[arg.replace('ugreen-native-identify-disk4','ugreen-identify-bay-fixture') for arg in args]
  if args[0]=='/usr/bin/systemd-run':
   args=[('DeviceAllow=' if a.startswith('DeviceAllow=') else 'CapabilityBoundingSet=' if a.startswith('CapabilityBoundingSet=') else 'BindsTo=ugreen-identify-parent-fixture.service' if a.startswith('BindsTo=') else 'After=ugreen-identify-parent-fixture.service' if a.startswith('After=') else a) for a in args]
  try: return real_run(args,**kwargs)
  except subprocess.CalledProcessError as e:
   print(e.stderr.decode() if isinstance(e.stderr,bytes) else e.stderr,flush=True);raise
 def calls():return [json.loads(x) for x in events.read_text().splitlines()] if events.exists() else []
 def wait(predicate):
  deadline=time.monotonic()+22
  while time.monotonic()<deadline:
   if predicate():return
   time.sleep(.1)
  raise AssertionError('fixture deadline')
 for unit in ('ugreen-identify-parent-fixture','ugreen-identify-bay-fixture'):
  assert real_run(['systemctl','show',unit,'--property=LoadState','--value'],capture_output=True,text=True).stdout.strip()=='not-found'
 real_run(['systemd-run','--quiet','--collect','--unit=ugreen-identify-parent-fixture','/usr/bin/sleep','60'],check=True)
 try:
  with patch('subprocess.run',side_effect=isolated):
   for early in ('natural','cancel','parent-stop'):
    events.unlink(missing_ok=True)
    assert module['identify_action'](release,settings,digest,'disk4',True)['running']
    wait(lambda:['led-ctl','identify','disk4','15'] in calls())
    if early=='cancel':module['identify_action'](release,settings,digest,'disk4',False)
    if early=='parent-stop':real_run(['systemctl','stop','ugreen-identify-parent-fixture'],check=True)
    wait(lambda:real_run(['systemctl','is-active','--quiet','ugreen-identify-bay-fixture'],capture_output=True).returncode!=0)
    assert ['led-ctl','identify-stop','disk4'] in calls()
    assert real_run(['systemctl','is-failed','--quiet','ugreen-identify-bay-fixture'],capture_output=True).returncode!=0
  print('PASS bounded native identification completes, cancels and follows parent-service stop with restoration; fake executable, no hardware devices')
 finally:
  real_run(['systemctl','stop','ugreen-identify-parent-fixture'],capture_output=True)
  real_run(['systemctl','stop','ugreen-identify-bay-fixture'],capture_output=True)
  real_run(['systemctl','reset-failed','ugreen-identify-bay-fixture'],capture_output=True)
  events.unlink(missing_ok=True)
