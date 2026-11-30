"""Reversible runtime-only TrueNAS alert extension and shutdown LED lifecycle."""
import contextlib
import fcntl
import hashlib
import hmac
import json
from pathlib import Path
import os
import re
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time

SOURCE = Path('/usr/lib/python3/dist-packages/middlewared/alert/source')
RUNTIME = Path('/run/ugreen-native-alert-extension')
HOST_LOCK = Path('/run/ugreen-native-manage.lock')
QUEUED_LOCK_WAIT = 12


def alert_module_bytes(directory, settings):
    # Bootstrap already verifies the settings directory and source manifest.
    # Render only the fixed path declaration in the runtime copy, never in the
    # signed release. A different configured path must force a middleware reload.
    value = str(settings)
    if (not re.fullmatch(r'/mnt/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)+/settings', value)
            or any(part in ('.','..') for part in value.split('/'))):
        raise ValueError('unsupported native settings path for alerts')
    source = (directory / 'ugreen_alerts.py').read_bytes()
    declaration = b"ALERT_SETTINGS = Path('/mnt/services/ugreen-native/settings')"
    if source.count(declaration) != 1:
        raise ValueError('missing or ambiguous native alert settings declaration')
    return source.replace(declaration, f'ALERT_SETTINGS = Path({value!r})'.encode('ascii'), 1)


def install_alerts(directory, settings):
    module = alert_module_bytes(directory, settings)
    digest = hashlib.sha256(module).hexdigest()
    target = subprocess.check_output(['findmnt','-n','-o','TARGET','-T',str(SOURCE)],text=True).strip()
    if target == str(SOURCE):
        if not (RUNTIME/'source').exists() or not SOURCE.samefile(RUNTIME/'source'):
            raise ValueError('unexpected middleware alert source mount')
        if hashlib.sha256((SOURCE/'ugreen_alerts.py').read_bytes()).hexdigest() == digest:
            return False
        subprocess.run(['umount',str(SOURCE)],check=True)
    if RUNTIME.exists(): shutil.rmtree(RUNTIME)
    RUNTIME.mkdir(mode=0o700)
    shutil.copytree(SOURCE,RUNTIME/'source',ignore=shutil.ignore_patterns('__pycache__','*.pyc'))
    (RUNTIME/'source/ugreen_alerts.py').write_bytes(module)
    # Validate against the installed middleware API before mounting anything.
    code='import runpy,sys; runpy.run_path(sys.argv[1])'
    subprocess.run(['/usr/bin/python3','-I','-B','-c',code,str(RUNTIME/'source/ugreen_alerts.py')],check=True,timeout=30)
    subprocess.run(['mount','--bind',str(RUNTIME/'source'),str(SOURCE)],check=True)
    try:
        subprocess.run(['mount','-o','remount,bind,ro',str(SOURCE)],check=True)
    except BaseException:
        subprocess.run(['umount',str(SOURCE)],check=True)
        raise
    (RUNTIME/'manifest.json').write_text(json.dumps({'module_sha256':digest,'source':str(SOURCE)}))
    return True


def install_shutdown(directory, release, settings, digest):
    if subprocess.run(['systemctl','is-active','--quiet','ugreen-native-shutdown-led.service']).returncode == 0:
        return
    devices=list(Path('/sys/devices/platform/AMDI0010:00').glob('i2c-*'))
    if len(devices)!=1: raise ValueError('expected one GT I2C adapter')
    props=['Type=oneshot','RemainAfterExit=yes','Before=ugreen-native-led.service','TimeoutStopSec=30s',
           'ProtectSystem=strict','ProtectHome=yes','PrivateNetwork=yes','NoNewPrivileges=yes',
           'CapabilityBoundingSet=CAP_NET_RAW','DevicePolicy=closed',f'DeviceAllow=/dev/{devices[0].name} rw',
           f'BindReadOnlyPaths={settings}:/run/ugreen-native-settings','ReadWritePaths=/run',
           f'RequiresMountsFor={release} {directory} {settings}',
           f'ExecStop=/usr/bin/python3 -I -B {directory}/shutdown-led.py {release}/ugreen-nas {digest}']
    cmd=['systemd-run','--unit=ugreen-native-shutdown-led']
    for prop in props: cmd+=['-p',prop]
    subprocess.run(cmd+['/usr/bin/true'],check=True,timeout=30)


def install_and_schedule_alerts(directory, settings):
    if install_alerts(directory, settings):
        # Detach from POSTINIT: let the calling middleware job finish before restart.
        subprocess.run(['systemd-run','--unit=ugreen-alert-extension-reload','--on-active=30s',
                        '/usr/bin/python3','-I','-B',str(directory/'host-integration.py'),'reload'],check=True,timeout=30)


def reload_alerts():
    try:
        subprocess.run(['systemctl','restart','middlewared.service'],check=True,timeout=90)
        for attempt in range(30):
            result=subprocess.run(['midclt','call','alert.run_source','UGREENControl'],capture_output=True,timeout=10)
            if result.returncode == 0:
                print('PASS native alert source loaded',flush=True)
                return
            time.sleep(2)
        raise RuntimeError('native alert source failed its middleware probe')
    except BaseException:
        if (RUNTIME/'source').exists() and SOURCE.samefile(RUNTIME/'source'):
            subprocess.run(['umount',str(SOURCE)],check=True)
            subprocess.run(['systemctl','restart','middlewared.service'],check=True,timeout=90)
        raise


# These are the installer-owned roles, not a prefix match. An identical
# comment alone does not authorize removing an edited or foreign task.
TASK_ROLES = (
    ('UGREEN GT native telemetry', 'start-telemetry.sh', ('gt-tach',)),
    ('UGREEN GT native LED readback', 'start-panel.sh', ('panel.py',)),
    ('UGREEN GT read-only inventory', 'start-inventory.sh', ('read-inventory.py', 'ugreen-nas', 'passive_history.py')),
    ('UGREEN native administration and enabled services', 'bootstrap.py', ()),
)
# Stop UI administration first, timers before the units they can start,
# calibration before fan control, and the optional shutdown effect first.
CLEAN_UNITS = (
    'ugreen-native-admin.service', 'ugreen-alert-extension-reload.timer',
    'ugreen-alert-extension-reload.service', 'ugreen-gt-inventory.timer',
    'ugreen-gt-disk-temperatures.timer', 'ugreen-native-shutdown-led.service',
    'ugreen-native-calibration.service', 'ugreen-native-shutdown-test.service',
    *(f'ugreen-native-identify-disk{i}.service' for i in range(1, 5)),
    'ugreen-native-button.service', 'ugreen-native-mqtt.service',
    'ugreen-native-led.service', 'ugreen-native-control.service',
    'ugreen-native-status.service', 'ugreen-gt-inventory.service',
    'ugreen-gt-disk-temperatures.service', 'ugreen-gt-panel.service',
    'ugreen-gt-telemetry.service',
)


def host_command(*args, timeout=20):
    return subprocess.check_output(args, text=True, timeout=timeout).strip()


def middleware(method, *args):
    return json.loads(host_command('midclt', 'call', method, *map(json.dumps, args)) or 'null')


def task_commands(directory, release, settings):
    admin = json.loads((directory / 'manifest.json').read_text())
    native = json.loads((release / 'manifest.json').read_text())
    result = {}
    for role, (comment, script, files) in enumerate(TASK_ROLES):
        if role < 3:
            code = 'import hashlib,pathlib,subprocess,sys; b=pathlib.Path(sys.argv[1],'+repr(script)+').read_bytes(); sys.exit(subprocess.run(["/bin/sh","-s","--",*sys.argv[1:]],input=b).returncode if hashlib.sha256(b).hexdigest()=='+repr(native[script])+' else 1)'
            args = ['/usr/bin/python3','-I','-c',code,str(release),*[native[name] for name in files]]
            if role == 2:
                args.append(str(settings))
        else:
            code = 'import hashlib,pathlib,subprocess,sys; p=pathlib.Path(sys.argv[1]); sys.exit(subprocess.run(["/usr/bin/python3","-I","-B",*sys.argv[1:]]).returncode if hashlib.sha256(p.read_bytes()).hexdigest()=='+repr(admin[script])+' else 1)'
            args = ['/usr/bin/python3','-I','-c',code,str(directory / script),str(release),str(settings),native['ugreen-nas']]
        result[comment] = 'exec '+shlex.join(args)
    return result


def cleanup_context(directory, release, settings, digest):
    if release != directory.parent / 'native' or settings != directory.parent.parent / 'settings':
        raise ValueError('cleanup requires the installed native release and its own settings')
    for path in (directory, release, settings, settings.parent / 'api'):
        for node in (path, *path.parents):
            stat = node.lstat()
            if node.is_symlink() or stat.st_uid != 0 or stat.st_mode & 0o022:
                raise ValueError('cleanup requires protected installation paths')
    if Path('/sys/class/dmi/id/product_name').read_text().strip() != 'DXP4800 GT':
        raise ValueError('unvalidated NAS model')
    manifest = json.loads((directory / 'manifest.json').read_text())
    if hashlib.sha256(Path(__file__).read_bytes()).hexdigest() != manifest['host-integration.py']:
        raise ValueError('host integration digest mismatch')
    if hashlib.sha256((release / 'ugreen-nas').read_bytes()).hexdigest() != digest:
        raise ValueError('native release digest mismatch')


def owned_tasks(directory, release, settings):
    commands = task_commands(directory, release, settings)
    seen = set()
    tasks = []
    for task in middleware('initshutdownscript.query'):
        comment = task['comment']
        if comment not in commands:
            continue
        if (comment in seen or type(task['id']) is not int or task['id'] <= 0 or task['when'] != 'POSTINIT'
                or task['type'] != 'COMMAND' or task['command'] != commands[comment]):
            raise ValueError('an installed startup task differs from the signed release; inspect it in TrueNAS')
        seen.add(comment)
        tasks.append(task)
    return sorted(tasks, key=lambda task: task['id'])


def active_host_cleanup(directory, release, settings, digest):
    cleanup_context(directory, release, settings, digest)
    tasks = owned_tasks(directory, release, settings)
    current = {name: hashlib.sha256((settings / name).read_bytes()).hexdigest()
               for name in ('fan.cfg', 'leds.cfg') if (settings / name).exists()}
    token = hashlib.sha256(json.dumps([tasks, current, str(release), digest], sort_keys=True).encode()).hexdigest()
    return tasks, token


def verify_owned_unit(name, directory, release):
    properties = ('LoadState','Transient','FragmentPath','ExecStart','ExecStop','WorkingDirectory','Unit')
    output = host_command('systemctl','show',name,*[f'--property={item}' for item in properties])
    state = dict(line.split('=',1) for line in output.splitlines() if '=' in line)
    if state.get('LoadState') == 'not-found':
        return False
    if state.get('Transient') != 'yes' or state.get('FragmentPath') != f'/run/systemd/transient/{name}':
        raise ValueError('refusing to stop an unrecognized unit: ' + name)
    if name.endswith('.timer'):
        if state.get('Unit') != name.removesuffix('.timer') + '.service':
            raise ValueError('unexpected timer target: ' + name)
    elif not (state.get('WorkingDirectory') == str(release) or
              any(str(path) + '/' in (state.get('ExecStart','') + state.get('ExecStop','')) for path in (directory, release))):
        raise ValueError('unit is not tied to the installed release: ' + name)
    return True


def cleanup_receipt(settings, status):
    output = settings.parent / 'api' / 'cleanup-status.json'
    fd, name = tempfile.mkstemp(prefix='.cleanup-', dir=output.parent)
    try:
        with os.fdopen(fd, 'w') as stream:
            os.fchmod(stream.fileno(), 0o644)
            json.dump({'state': status}, stream)
        os.replace(name, output)
    finally:
        Path(name).unlink(missing_ok=True)


def locked_cleanup(directory, release, settings, digest, expected):
    tasks, token = active_host_cleanup(directory, release, settings, digest)
    if not hmac.compare_digest(token, expected):
        raise ValueError('startup tasks or saved settings changed; review the cleanup again')
    jobs = host_command('systemctl','list-jobs','--no-legend','--no-pager')
    if any(target in jobs for target in ('shutdown.target','reboot.target','poweroff.target','halt.target','kexec.target')):
        raise ValueError('wait for the host shutdown to finish')
    # Preflight all known units and the alert overlay before changing anything.
    for name in CLEAN_UNITS:
        verify_owned_unit(name, directory, release)
    target = host_command('findmnt','-n','-o','TARGET','-T',str(SOURCE))
    mounted = target == str(SOURCE)
    has_overlay = RUNTIME.exists()
    if has_overlay:
        manifest = json.loads((RUNTIME/'manifest.json').read_text())
        module = RUNTIME/'source'/'ugreen_alerts.py'
        if (RUNTIME.is_symlink() or manifest.get('source') != str(SOURCE)
                or manifest.get('module_sha256') != hashlib.sha256(module.read_bytes()).hexdigest()):
            raise ValueError('unexpected middleware alert extension files')
    if mounted and (not has_overlay or not SOURCE.samefile(RUNTIME/'source')):
        raise ValueError('unexpected middleware alert source mount')
    # Establish firmware fan ownership through the existing restore hook.
    for name in CLEAN_UNITS:
        if verify_owned_unit(name, directory, release):
            host_command('systemctl','stop',name, timeout=45)
            active = host_command('systemctl','show',name,'--property=ActiveState','--value')
            if active not in ('inactive','failed'):
                raise RuntimeError('native service is still active: ' + name)
            if name == 'ugreen-native-control.service':
                baseline = Path('/run/ugreen-nas-control.bios')
                receipt = Path('/run/ugreen-native-restored')
                if baseline.exists() and (not receipt.exists() or receipt.read_text() != hashlib.sha256(baseline.read_bytes()).hexdigest()):
                    raise RuntimeError('firmware cooling handback could not be verified')
    if owned_tasks(directory, release, settings) != tasks:
        raise ValueError('startup tasks changed during cleanup; inspect the remaining tasks')
    for task in tasks:
        middleware('initshutdownscript.delete', task['id'])
    if owned_tasks(directory, release, settings):
        raise RuntimeError('native startup tasks remain')
    if mounted:
        host_command('umount',str(SOURCE))
    if has_overlay:
        # Keep the owned RAM tree until reload succeeds so a failed reload is
        # distinguishable from a completed cleanup on a retry.
        host_command('systemctl','restart','middlewared.service', timeout=90)
        shutil.rmtree(RUNTIME)


def protect_lock_parent(path):
    for part in (path, *path.parents):
        info = part.lstat()
        if part.is_symlink() or info.st_uid != 0 or info.st_mode & 0o022:
            raise ValueError('unsafe native host lock directory')


@contextlib.contextmanager
def exclusive_host_operation(wait=0):
    # Same singleton lock as release/manager.py. The installed host helper
    # deliberately does not depend on the operator's release tools.
    protect_lock_parent(HOST_LOCK.parent)
    fd = os.open(HOST_LOCK, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_nlink != 1
                or info.st_mode & 0o077):
            raise ValueError('unsafe native host lock')
        deadline = time.monotonic() + wait
        while True:
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError as error:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise RuntimeError('another native host operation is running') from error
                time.sleep(min(remaining, 0.2))
        yield
    finally:
        os.close(fd)


def clean_host(directory, release, settings, digest, expected, queued=False):
    cleanup_context(directory, release, settings, digest)
    try:
        with exclusive_host_operation(QUEUED_LOCK_WAIT if queued else 0), contextlib.ExitStack() as stack:
            for path in (settings.parent / '.release.lock', settings / '.settings.lock'):
                fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
                stream = stack.enter_context(os.fdopen(fd, 'r+'))
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            if queued:
                cleanup_receipt(settings, 'running')
            locked_cleanup(directory, release, settings, digest, expected)
            if queued:
                cleanup_receipt(settings, 'complete')
    except BaseException:
        if queued:
            # Only the singleton transient cleanup unit owns browser receipts.
            # A direct CLI attempt must never replace a queued job's result.
            cleanup_receipt(settings, 'failed')
        raise


def queue_cleanup(directory, release, settings, digest, expected):
    with exclusive_host_operation():
        _, token = active_host_cleanup(directory, release, settings, digest)
        if not isinstance(expected, str) or not hmac.compare_digest(token, expected):
            raise ValueError('startup tasks or saved settings changed; review the cleanup again')
        # Independent host unit so the requesting admin socket can stop itself.
        # Only replace a prior receipt after systemd accepts this singleton job.
        subprocess.run(['systemd-run','--unit=ugreen-native-host-cleanup','--on-active=3s','--collect',
                        '/usr/bin/python3','-I','-B',str(directory/'host-integration.py'),
                        'cleanup-queued',str(release),str(settings),digest,expected],check=True,timeout=10)
        cleanup_receipt(settings, 'queued')
    return {'state': 'queued'}


if __name__ == '__main__':
    if sys.argv[1:] == ['reload']:
        reload_alerts()
    elif len(sys.argv) == 5 and sys.argv[1] == 'cleanup-plan':
        tasks, token = active_host_cleanup(Path(__file__).resolve().parent, Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4])
        print(json.dumps({'tasks': [row['comment'] for row in tasks], 'expected': token}))
    elif len(sys.argv) == 6 and sys.argv[1] in ('cleanup', 'cleanup-queued'):
        clean_host(Path(__file__).resolve().parent,Path(sys.argv[2]),Path(sys.argv[3]),sys.argv[4],sys.argv[5],
                   queued=sys.argv[1] == 'cleanup-queued')
    else:
        raise SystemExit('unsupported host integration command')
