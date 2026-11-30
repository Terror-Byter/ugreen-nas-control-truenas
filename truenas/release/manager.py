#!/usr/bin/python3
"""Verified TrueNAS release planning, transactional activation and rollback (GT only)."""
import argparse
import contextlib
import copy
import fcntl
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shlex
import socket
import ssl
import stat
import subprocess
import tarfile
import tempfile
import time
import urllib.error
import urllib.request
import uuid

BASE = Path('/mnt/services/ugreen-native')
HOST_LOCK = Path('/run/ugreen-native-manage.lock')
NATIVE = ('gt-tach','ugreen-nas','start-telemetry.sh','start-panel.sh','start-inventory.sh','read-inventory.py','passive_history.py','panel.py')
ADMIN = ('admin.py','bootstrap.py','settings.py','control-service.py','calibration-service.py','test-admin.py','finish-control.py','led-service.py','led-settings.py','test-peripheral-services.py','native-status.py','disk-temperatures.py','host-integration.py','shutdown-led.py','ugreen_alerts.py')
COMMENTS = ('UGREEN GT native telemetry','UGREEN GT native LED readback','UGREEN GT read-only inventory','UGREEN native administration and enabled services')
OPTIONAL = ('ugreen-native-control','ugreen-native-mqtt','ugreen-native-led','ugreen-native-button')
UNITS = (*OPTIONAL,'ugreen-native-shutdown-led','ugreen-native-admin','ugreen-native-status','ugreen-gt-inventory.timer','ugreen-gt-inventory','ugreen-gt-panel','ugreen-gt-telemetry')
EXTENSION = Path('/usr/lib/python3/dist-packages/middlewared/alert/source/ugreen_alerts.py')

def sha(data): return hashlib.sha256(data).hexdigest()
def canonical(value): return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def plan_token(state, artifact, compose=None): return sha(canonical({'state':state,'artifact':artifact,'compose':compose}))
def require(ok, message):
    if not ok: raise ValueError(message)

def unique(pairs):
    result={}
    for key,value in pairs:
        require(key not in result,'duplicate JSON key');result[key]=value
    return result

def package(path, expected):
    require(re.fullmatch('[0-9a-f]{64}',expected or ''),'provide the independently recorded package SHA-256')
    require(path.stat().st_size <= 256*1024*1024,'package too large')
    raw=path.read_bytes();require(sha(raw)==expected,'package digest mismatch')
    files={};total=0
    with tarfile.open(fileobj=io.BytesIO(raw),mode='r:gz') as archive:
        allowed={'release.json'}|{'native/'+n for n in NATIVE}|{'admin/'+n for n in ADMIN}
        for member in archive:
            require(member.name in allowed and member.name not in files and member.isfile(),'unexpected, duplicate or nonregular package entry')
            total+=member.size
            require(0<=member.size<=64*1024*1024 and total<=128*1024*1024,'unpacked package too large')
            files[member.name]=archive.extractfile(member).read()
        require(set(files)==allowed,'incomplete package')
    meta=json.loads(files.pop('release.json'),object_pairs_hook=unique)
    require(set(meta)=={'schema','version','model','truenas','image','image_id','files'},'unknown release metadata')
    require(meta['schema']==1 and meta['model']=='DXP4800 GT' and meta['truenas']=='25.10','unsupported package compatibility')
    require(re.fullmatch('[A-Za-z0-9_.-]{1,80}',meta['version']),'invalid release version')
    require(re.fullmatch('[A-Za-z0-9][A-Za-z0-9_./:@-]{0,200}',meta['image']),'invalid image reference')
    require(re.fullmatch('sha256:[0-9a-f]{64}',meta['image_id']),'invalid image identity')
    require(meta['files']=={n:sha(b) for n,b in files.items()},'package file digest mismatch')
    for name in ('native/gt-tach','native/ugreen-nas'):
        require(files[name].startswith(b'\x7fELF\x02\x01') and files[name][18:20]==b'\x3e\x00','native binaries must be Linux/amd64 ELF')
    return meta,files

def atomic(path, value):
    path.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(dir=path.parent,prefix='.pending-')
    try:
        with os.fdopen(fd,'wb') as f:f.write(canonical(value));f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
        fd=os.open(path.parent,os.O_RDONLY)
        try:os.fsync(fd)
        finally:os.close(fd)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

# Healthy indicators look like the GT's stock panel, not the upstream
# project's green network and amber disk defaults for ordinary activity.
STOCK_LED_DEFAULTS = (
    b'mode="status"\npower_brightness="255"\npower_effect="none"\n'
    b'netdev_status="activity"\nnetdev_speed_enabled="0"\nactivity_enabled="1"\n'
    b'disk_color_mode="own"\ndisk_error_color="255 160 0"\nsmart_color="255 160 0"\n'
    b'error_enabled="1"\nsmart_enabled="1"\nsync_enabled="0"\n'
    + b''.join(name + b'_color="255 255 255"\n'
               for name in (b'power', b'netdev', b'disk1', b'disk2', b'disk3', b'disk4'))
)

LED_UNIT = 'ugreen-native-led'
INITIAL_FAN_DEFAULTS = b'fan_control="0"\nmode="bios"\nmqtt_enabled="0"\n'
STOCK_FAN_DEFAULTS = INITIAL_FAN_DEFAULTS + b'native_led_enabled="1"\n'


def create_default_file(path, data):
    if path.exists():
        return
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.initial-defaults-')
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        # Publish a complete file without ever replacing a saved profile.
        try:
            os.link(tmp, path)
        except FileExistsError:
            pass
    finally:
        os.unlink(tmp)
    fd = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def starts_stock_panel(before):
    if before['app'] is not None or before['tasks']:
        return False
    settings = before['settings']
    if not settings:
        return True
    # Rollback retains settings; an interrupted first install may also have
    # published fan.cfg but not leds.cfg. Retry the same safety checks only
    # for those exact default bytes, never for a changed or imported profile.
    defaults = {'fan.cfg': sha(STOCK_FAN_DEFAULTS), 'leds.cfg': sha(STOCK_LED_DEFAULTS)}
    return 'fan.cfg' in settings and all(defaults.get(name) == digest for name,digest in settings.items())


def seed_install_defaults(settings, stock_panel):
    create_default_file(settings/'fan.cfg', STOCK_FAN_DEFAULTS if stock_panel else INITIAL_FAN_DEFAULTS)
    create_default_file(settings/'leds.cfg', STOCK_LED_DEFAULTS)


def stock_power_observed(sample, since, now):
    if not isinstance(sample, dict):
        return False
    timestamp = sample.get('sample_time')
    if type(timestamp) is not int or not since <= timestamp <= now or now - timestamp > 15:
        return False
    leds = sample.get('leds')
    power = leds.get('power') if isinstance(leds, dict) else None
    return (sample.get('model') == 'DXP4800 GT' and isinstance(power, dict)
            and power.get('mode') == 'on' and power.get('brightness') == 255
            and power.get('rgb') == [255, 255, 255])


def protected(path):
    for part in (path,*path.parents):
        st=part.lstat();require(not part.is_symlink() and st.st_uid==0 and not st.st_mode&0o022,'unsafe root-owned path: '+str(part))

def validate_native_root(value):
    require(re.fullmatch(r'/mnt/[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)+', value)
            and all(part not in ('.','..') for part in value.split('/')),
            'native root must be an absolute directory below /mnt/<pool>')
    path=Path(value)
    protected(path if path.exists() or path.is_symlink() else path.parent)
    if path.exists():
        require(path.is_dir(), 'native root is not a directory')
    return path


@contextlib.contextmanager
def configured_native_root(value):
    global BASE
    previous=BASE
    if value is not None:
        BASE=validate_native_root(value)
    try:
        yield BASE
    finally:
        BASE=previous


def ensure_task_root(tasks):
    def relative(path):
        target = Path(path)
        if not target.is_absolute() or '..' in target.parts or BASE not in target.parents:
            return ()
        return target.relative_to(BASE).parts

    def layout(path, category):
        parts = relative(path)
        if len(parts) == 2 and re.fullmatch(r'release-[0-9a-f]{24}', parts[0]) and parts[1] == category:
            return parts[0]
        # Pre-manager installs used separate direct native/admin directories.
        if len(parts) == 1 and (parts[0] == category
                or re.fullmatch(category+r'-release\.[A-Za-z0-9_-]+', parts[0])):
            return 'legacy'
        return None

    foreign = 'native startup tasks belong to another root; select their existing root'
    for role, task in tasks.items():
        fields = shlex.split(task['command'])
        require(len(fields) >= 6, 'unrecognized native startup command')
        if role == '3':
            require(len(fields) >= 9 and Path(fields[5]).name == 'bootstrap.py',
                    'unrecognized native bootstrap command')
            admin, native = layout(str(Path(fields[5]).parent), 'admin'), layout(fields[6], 'native')
            require(admin is not None and admin == native and Path(fields[7]) == BASE/'settings', foreign)
        else:
            require(layout(fields[5], 'native') is not None, foreign)
            # Legacy inventory allowed an omitted settings path.
            if role == '2' and len(fields) > 9:
                require(Path(fields[9]) == BASE/'settings', foreign)


def file_hashes(path):
    if not path.exists():return {}
    result={}
    for p in sorted(path.rglob('*')):
        require(not p.is_symlink(),'symlink in configuration')
        if p.is_file() and p.name!='.settings.lock':result[str(p.relative_to(path))]=sha(p.read_bytes())
    return result

def managed_login_dir(compose, config):
    if not (config/'managed-login').is_file():return None
    mounts=[v for v in compose['services']['monitor']['volumes'] if isinstance(v,dict) and v.get('target')=='/login']
    require(len(mounts)==1 and mounts[0].get('type')=='bind' and mounts[0].get('read_only') is False,
            'managed login requires a dedicated writable bind')
    return Path(mounts[0]['source'])

def access_hashes(compose, config):
    result=file_hashes(config)
    login=managed_login_dir(compose,config)
    if login:
        for name in ('users.htpasswd','guest-view'):
            path=login/name
            require(not path.is_symlink(),'symlink in login state')
            if path.is_file():result['login/'+name]=sha(path.read_bytes())
    return result

def tasks_by_role(tasks, complete=True):
    require(isinstance(tasks,list),'invalid startup task list')
    result={};identities=set()
    for task in tasks:
        require(isinstance(task,dict),'invalid startup task record')
        comment=task.get('comment')
        if comment not in COMMENTS:
            continue
        role=str(COMMENTS.index(comment))
        require(role not in result,'duplicate owned startup task')
        require(task.get('type')=='COMMAND' and task.get('when')=='POSTINIT','unexpected owned task type')
        identity=task.get('id')
        require(type(identity) is int and identity>0 and identity not in identities,'invalid or duplicate owned task id')
        identities.add(identity)
        result[role]=task
    require(not complete or len(result) in (0,4),'partial legacy installation: recover or reconcile tasks first')
    return result

def startup(root,meta):
    native=root/'native';admin=root/'admin';h=meta['files'];result={}
    for role,script,files in [('0','start-telemetry.sh',['gt-tach']),('1','start-panel.sh',['panel.py']),('2','start-inventory.sh',['read-inventory.py','ugreen-nas','passive_history.py'])]:
        code='import hashlib,pathlib,subprocess,sys; b=pathlib.Path(sys.argv[1],'+repr(script)+').read_bytes(); sys.exit(subprocess.run(["/bin/sh","-s","--",*sys.argv[1:]],input=b).returncode if hashlib.sha256(b).hexdigest()=='+repr(h['native/'+script])+' else 1)'
        args=['/usr/bin/python3','-I','-c',code,str(native),*[h['native/'+n] for n in files]]
        if role=='2':args.append(str(BASE/'settings'))
        result[role]='exec '+shlex.join(args)
    code='import hashlib,pathlib,subprocess,sys; p=pathlib.Path(sys.argv[1]); sys.exit(subprocess.run(["/usr/bin/python3","-I","-B",*sys.argv[1:]]).returncode if hashlib.sha256(p.read_bytes()).hexdigest()=='+repr(h['admin/bootstrap.py'])+' else 1)'
    result['3']='exec '+shlex.join(['/usr/bin/python3','-I','-c',code,str(admin/'bootstrap.py'),str(native),str(BASE/'settings'),h['native/ugreen-nas']])
    return result

SERVICE_FLAGS={'ugreen-native-control':('fan','fan_control'),'ugreen-native-mqtt':('mqtt','mqtt_enabled'),'ugreen-native-led':('led','native_led_enabled'),'ugreen-native-button':('button','panel_power_shutdown')}

def service_selection(commands, optional, config):
    if optional is None:return commands
    for unit,state in optional.items():
        require(state in ('active','inactive'),'wait for native services to settle')
        require(state!='active' or config.get(SERVICE_FLAGS[unit][1])=='1','active service has a disabled saved opt-in; reconcile before upgrading')
    script=Path(shlex.split(commands['3'])[5])
    selected=[SERVICE_FLAGS[n][0] for n,state in optional.items() if state=='active']
    result=dict(commands)
    if b'--start-services' in script.read_bytes():
        result['3']+=' '+shlex.join(['--start-services',*selected])
    else:
        require(all(state=='active' or config.get(SERVICE_FLAGS[n][1])!='1' for n,state in optional.items()),'legacy bootstrap cannot preserve an enabled but inactive service')
    return result

def config_values():
    path=BASE/'settings/fan.cfg'
    return {k.strip():v.strip().strip('"') for line in path.read_text().splitlines() if '=' in line for k,v in [line.split('=',1)]} if path.exists() else {}

class Host:
    def run(self,args,**kwargs):return subprocess.run(args,check=True,capture_output=True,text=True,timeout=kwargs.pop('timeout',120),**kwargs).stdout
    def api(self,method,*args,job=False):
        out=self.run(['midclt','call',*(['--job'] if job else []),method,*[json.dumps(a) for a in args]],timeout=240 if job else 20)
        if job or not out.strip():return None
        if out.strip() in ('True','False','None'):return {'True':True,'False':False,'None':None}[out.strip()]
        return out.strip() if method=='system.version' else json.loads(out)
    def image_id(self,reference):return json.loads(self.run(['docker','image','inspect',reference]))[0]['Id']
    def check_retained_image(self,state):
        if state['app']:
            require(self.image_id(state['app']['services']['monitor']['image'])==state['image_id'],'previous image tag changed; retain its exact image before proceeding')
    def unit(self,name):
        return self.run(['systemctl','show',name if '.' in name else name+'.service','-p','ActiveState','--value']).strip()
    def stop(self):
        # Stop dependent hooks before collecting failed app-owned transient units.
        names=tuple(unit if '.' in unit else unit+'.service' for unit in
                    ('ugreen-alert-extension-reload.timer','ugreen-alert-extension-reload',*UNITS))
        for name in names:
            if self.run(['systemctl','show',name,'-p','LoadState','--value']).strip()!='not-found':
                self.run(['systemctl','stop',name],timeout=90)
        for name in names:
            if self.unit(name)=='failed':
                fragment=self.run(['systemctl','show',name,'-p','FragmentPath','--value']).strip()
                require(fragment=='/run/systemd/transient/'+name,'refusing to reset a non-transient unit: '+name)
                self.run(['systemctl','reset-failed',name])
                deadline=time.monotonic()+8
                while Path(fragment).exists():
                    require(time.monotonic()<deadline,'transient unit was not collected: '+name)
                    time.sleep(0.2)
    def snapshot(self,app,partial=False):
        names={r['id'] for r in self.api('app.query')}
        compose=self.api('app.config',app) if app in names else None
        tls=self.config_dir(compose) if compose else None
        try:identity=json.loads(self.run(['docker','inspect','ix-'+app+'-monitor-1']))[0]['Image'] if compose else None
        except subprocess.CalledProcessError:
            if not partial:raise
            identity=None
        tasks=self.owned_tasks(complete=not partial)
        return {'app':compose,'image_id':identity,'tasks':tasks,'settings':file_hashes(BASE/'settings'),
                'tls':access_hashes(compose,tls) if tls else {},'optional':{n:self.unit(n) for n in OPTIONAL}}
    def preflight_stock_panel(self,binary):
        conflicts=json.loads(self.run([str(binary),'fan','conflicts'],timeout=15))
        require(isinstance(conflicts,list) and all(isinstance(row,dict) for row in conflicts),
                'could not verify competing LED services')
        require(not any(row.get('severity')=='block' and 'led' in (row.get('controls') or [])
                        for row in conflicts),'another service already controls the LEDs')

    def verify_stock_panel(self,since):
        deadline=time.monotonic()+25
        while time.monotonic()<deadline:
            if self.unit(LED_UNIT)=='active':
                try:
                    sample=json.loads(Path('/run/ugreen-nas-monitor/panel.json').read_text())
                    if stock_power_observed(sample,since,time.time()):
                        return
                except (OSError,ValueError):
                    pass
            time.sleep(1)
        raise RuntimeError('first-install LED check failed: no fresh steady white power-light readback')

    def config_dir(self,compose):
        volumes=compose['services']['monitor']['volumes']
        matches=[Path(v['source']) for v in volumes if isinstance(v,dict) and v.get('target')=='/config']
        require(len(matches)==1,'one explicit /config bind required')
        return matches[0]
    def preflight(self,meta,compose):
        require(os.geteuid()==0,'run the host manager as root')
        require(Path('/sys/class/dmi/id/product_name').read_text().strip()==meta['model'],'unvalidated NAS model')
        require(self.api('system.version').startswith('TrueNAS-'+meta['truenas']+'.'),'unvalidated TrueNAS version')
        image=json.loads(self.run(['docker','image','inspect',meta['image']]))[0]
        require(image['Id']==meta['image_id'] and image['Architecture']=='amd64','load the expected amd64 image first')
        require(compose is not None,'fresh installation requires --compose with resolved JSON and existing TLS/access files')
        monitor=compose['services']['monitor'];config=self.config_dir(compose)
        require(monitor.get('read_only') is True and monitor.get('user')=='33:33','monitor isolation missing')
        require('ALL' in monitor.get('cap_drop',[]) and not monitor.get('privileged',False),'monitor capability isolation missing')
        for name in ('tls.crt','tls.key'):require((config/name).is_file(),'missing TLS file: '+name)
        login=managed_login_dir(compose,config)
        require(((login or config)/'users.htpasswd').is_file(),'missing password file')
        require(any(isinstance(v,dict) and v.get('target')=='/control' and v.get('source')==str(BASE/'api') and v.get('read_only') is True for v in monitor['volumes']),'native administration socket bind missing')
        require('shutdown.target' not in self.run(['systemctl','list-jobs','--no-legend']),'host is shutting down')
    def owned_tasks(self,complete=True):
        tasks=tasks_by_role(self.api('initshutdownscript.query'),complete=complete)
        ensure_task_root(tasks)
        return tasks
    def set_tasks(self,commands):
        current=self.owned_tasks()
        for role,command in commands.items():
            data={'type':'COMMAND','command':command,'when':'POSTINIT','enabled':True,'timeout':90,'comment':COMMENTS[int(role)]}
            if role in current:self.api('initshutdownscript.update',current[role]['id'],{'command':command})
            else:self.api('initshutdownscript.create',data)
    def start(self,commands,optional=None):
        runtime=service_selection(commands,optional,config_values())
        for role in ('0','1','2','3'):self.run(['/bin/sh','-ec',runtime[role]],timeout=120)
    def app_set(self,app,compose):
        exists=any(r['id']==app for r in self.api('app.query'))
        if compose is None:
            if exists:self.api('app.delete',app,{'remove_images':False,'remove_ix_volumes':False},job=True)
        elif exists:self.api('app.update',app,{'custom_compose_config':compose},job=True)
        else:self.api('app.create',{'app_name':app,'custom_app':True,'custom_compose_config':compose},job=True)
    def settle(self):
        # Bootstrap may have scheduled a middleware reload. Let it finish before app mutation.
        deadline=time.monotonic()+180
        while time.monotonic()<deadline:
            timer=self.run(['systemctl','show','ugreen-alert-extension-reload.timer','-p','NextElapseUSecMonotonic','--value']).strip()
            reload_active=self.unit('ugreen-alert-extension-reload') in ('active','activating')
            try:
                if timer in ('','0','infinity') and not reload_active:
                    self.api('alert.run_source','UGREENControl');return
            except (subprocess.SubprocessError,ValueError):pass
            time.sleep(2)
        raise RuntimeError('middleware alert reload did not settle')
    def health(self,app,compose,commands,expected_image=None):
        self.settle()
        deadline=time.monotonic()+90;last=''
        while time.monotonic()<deadline:
            try:
                for name in ('tach','panel','inventory'):
                    value=json.loads(Path('/run/ugreen-nas-monitor',name+'.json').read_text())
                    require(0<=time.time()-value['sample_time']<=30,'stale '+name)
                require(self.unit('ugreen-native-admin')=='active' and self.unit('ugreen-native-status')=='active','native API/status inactive')
                admin=str(Path(shlex.split(commands['3'])[5]).parent)
                for role,unit in enumerate(('ugreen-gt-telemetry','ugreen-gt-panel','ugreen-gt-inventory')):
                    native=shlex.split(commands[str(role)])[5]
                    require(self.run(['systemctl','show',unit,'-p','WorkingDirectory','--value']).strip()==native,'native process target drift')
                require(admin in self.run(['systemctl','show','ugreen-native-admin','-p','ExecStart','--value']),'admin process target drift')
                if self.unit('ugreen-native-control')!='active':
                    tach=json.loads(Path('/run/ugreen-nas-monitor/tach.json').read_text())
                    require(all(tach['control']['firmware_curve'].values()) and not tach['control']['watchdog_armed'],'firmware fan ownership not restored')
                # Boot targets must match the saved transaction, not merely produce stale good readings.
                current=tasks_by_role(self.api('initshutdownscript.query'))
                require({k:t['command'] for k,t in current.items()}==commands,'startup target drift')
                require(self.api('app.get_instance',app)['state']=='RUNNING','app not running')
                image=self.image_id(compose['services']['monitor']['image'])
                require(expected_image is None or image==expected_image,'image tag changed during activation')
                container=json.loads(self.run(['docker','inspect','ix-'+app+'-monitor-1']))[0]
                require(container['Image']==image,'running image mismatch')
                ctx=ssl.create_default_context(cafile=str(self.config_dir(compose)/'tls.crt'))
                class NoRedirect(urllib.request.HTTPRedirectHandler):
                    def redirect_request(self,*args,**kwargs):return None
                opener=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPSHandler(context=ctx),NoRedirect())
                url=self.api('app.get_instance',app)['portals']['Web UI']
                login=managed_login_dir(compose,self.config_dir(compose))
                entry=(200,) if login and (login/'guest-view').is_file() else ((303,) if login else (401,))
                for endpoint,allowed in [('status.php',(200,401)),('cockpit.html',entry),('admin.html',(303,) if login else (401,)),('control.php',(401,))]:
                    try:r=opener.open(url+endpoint,timeout=5)
                    except urllib.error.HTTPError as error:r=error
                    with r:require(r.code in allowed,'unexpected HTTPS access policy')
                return
            except (OSError,ValueError,KeyError,subprocess.SubprocessError) as error:last=str(error);time.sleep(2)
        raise RuntimeError('release health failed: '+last)

def stage(meta,files,digest):
    root=BASE/('release-'+digest[:24])
    if root.exists():
        protected(root)
        require(all((root/name).is_file() and not (root/name).is_symlink() and sha((root/name).read_bytes())==sha(data) for name,data in files.items()),'existing staged release differs')
        require(json.loads((root/'release.json').read_text())==meta,'staged release metadata differs')
        for group in ('native','admin'):
            require(json.loads((root/group/'manifest.json').read_text())=={n.split('/',1)[1]:d for n,d in meta['files'].items() if n.startswith(group+'/')},'staged manifest differs')
        for item in root.rglob('*'):protected(item)
        return root
    temp=Path(tempfile.mkdtemp(prefix='.stage-',dir=BASE));temp.chmod(0o700)
    try:
        for name,data in files.items():
            p=temp/name;p.parent.mkdir(mode=0o700,exist_ok=True);
            with p.open('wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
            p.chmod(0o500 if name in ('native/ugreen-nas','native/gt-tach') else 0o400)
        for group in ('native','admin'):atomic(temp/group/'manifest.json',{n.split('/',1)[1]:d for n,d in meta['files'].items() if n.startswith(group+'/')})
        atomic(temp/'release.json',meta);os.rename(temp,root)
        fd=os.open(BASE,os.O_RDONLY)
        try:os.fsync(fd)
        finally:os.close(fd)
    finally:
        if temp.exists():
            import shutil
            shutil.rmtree(temp)
    return root

def rebound_task_id(identity,role):
    path=BASE/'task-rebindings.json'
    if not path.exists():return identity
    protected(path);record=json.loads(path.read_text());require(record.get('schema')==1,'unknown task mapping schema')
    aliases=record['roles'].get(role,{});seen=set()
    while str(identity) in aliases:
        require(identity not in seen,'cyclic task identity mapping');seen.add(identity)
        identity=aliases[str(identity)];require(type(identity) is int,'invalid task identity mapping')
    return identity

def restore(host,record):
    before=copy.deepcopy(record['before'])
    for role,task in before['tasks'].items():task['id']=rebound_task_id(task['id'],role)
    def checked_current_tasks():
        current = host.owned_tasks(complete=False)
        for role, task in before['tasks'].items():
            require(role in current and current[role]['id'] == task['id'], 'owned task was removed externally')
        return current

    # Refuse an invalid rollback before stopping any services or touching tasks.
    host.check_retained_image(before)
    checked_current_tasks()
    host.stop()
    # Recheck in case task ownership changed while services were stopping.
    current = checked_current_tasks()
    # Restore only owned tasks. New-install rollback removes only tasks created by this transaction.
    for role,task in current.items():
        if role not in before['tasks']:host.api('initshutdownscript.delete',task['id'])
    for role,task in before['tasks'].items():
        fields={k:task[k] for k in ('type','command','when','enabled','timeout','comment')}
        host.api('initshutdownscript.update',task['id'],fields)
    if before['tasks']:
        commands={k:t['command'] for k,t in before['tasks'].items()};host.start(commands,before['optional']);host.settle()
    else:
        source=EXTENSION.parent;runtime=Path('/run/ugreen-native-alert-extension/source')
        if runtime.exists() and source.samefile(runtime):host.run(['umount',str(source)]);host.run(['systemctl','restart','middlewared'],timeout=120)
    host.app_set(record['app_name'],before['app'])
    if before['app'] and before['tasks']:host.health(record['app_name'],before['app'],commands,before.get('image_id'))
    after=host.snapshot(record['app_name'])
    require(after['app']==before['app'] and after['tasks']==before['tasks'] and after['tls']==before['tls'] and after.get('image_id')==before.get('image_id') and after['optional']==before['optional'],'rollback did not restore app/tasks/TLS/runtime')
    return after

def activate(host,record,path,meta,commands,compose):
    atomic(path,record)
    mutated=False
    try:
        record['phase']='applying';atomic(path,record)
        mutated=True
        host.stop();host.set_tasks(commands)
        panel_since=int(time.time())+1
        host.start(commands,record['before']['optional'] if record['before']['tasks'] else None)
        if record.get('stock_panel'):
            host.verify_stock_panel(panel_since)
        host.settle();host.app_set(record['app_name'],compose);host.health(record['app_name'],compose,commands,meta.get('image_id'))
        after=host.snapshot(record['app_name'])
        require(after['settings']==record['before']['settings'],'settings changed during upgrade')
        if record['before']['tasks']:require(after['optional']==record['before']['optional'],'optional service state changed')
        require(after['tls']==record['before']['tls'] or record['before']['app'] is None,'TLS/access files changed')
        record.update(phase='applied',after=after);atomic(path,record)
    except BaseException as error:
        if not mutated:
            record.update(phase='aborted',error=type(error).__name__)
            with contextlib.suppress(OSError):atomic(path,record)
            raise
        record.update(phase='rolling-back',error=type(error).__name__)
        # A full dataset must not prevent restoring the previously running release.
        with contextlib.suppress(OSError):atomic(path,record)
        try:record['recovered']=restore(host,record);record['phase']='rolled-back'
        except BaseException as recovery:
            record.update(phase='rollback-failed',recovery_error=type(recovery).__name__)
            with contextlib.suppress(OSError):atomic(path,record)
            raise
        with contextlib.suppress(OSError):atomic(path,record)
        raise

@contextlib.contextmanager
def exclusive_host_operation():
    # Native services and startup roles are singleton across all pool paths.
    protected(HOST_LOCK.parent)
    fd=os.open(HOST_LOCK,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW|os.O_NONBLOCK,0o600)
    try:
        info=os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and info.st_uid==0 and info.st_nlink==1
                and not info.st_mode&0o077,'unsafe native host lock')
        try:
            fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise RuntimeError('another native host operation is running') from error
        yield
    finally:
        os.close(fd)


@contextlib.contextmanager
def locks():
    with exclusive_host_operation(), contextlib.ExitStack() as stack:
        BASE.mkdir(mode=0o700,exist_ok=True);protected(BASE)
        settings=BASE/'settings';settings.mkdir(mode=0o700,exist_ok=True);protected(settings)
        for p in (BASE/'.release.lock',settings/'.settings.lock'):
            fd=os.open(p,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600);f=stack.enter_context(os.fdopen(fd,'r+'))
            fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action',choices=('status','inspect','plan','apply','rollback-plan','rollback'))
    parser.add_argument('artifact',type=Path,nargs='?')
    parser.add_argument('--sha256');parser.add_argument('--expected');parser.add_argument('--app',default='ugreen-nas-monitor');parser.add_argument('--compose',type=Path)
    parser.add_argument('--native-root',help='protected native installation root below /mnt/<pool>')
    args=parser.parse_args()
    with configured_native_root(args.native_root):
        run_action(args)


def run_action(args):
    require(re.fullmatch('[a-z0-9][a-z0-9-]{0,60}',args.app),'invalid app name')
    host=Host()
    if args.action=='status':
        current=host.snapshot(args.app,partial=True)
        history=[{'transaction':str(p),'phase':r['phase'],'version':r.get('version')} for p in sorted((BASE/'deployments').glob('*.json')) if (r:=json.loads(p.read_text()))]
        print(json.dumps({'app':args.app,'image':current['app']['services']['monitor']['image'] if current['app'] else None,'tasks':{k:t['id'] for k,t in current['tasks'].items()},'services':current['optional'],'settings_digest':sha(canonical(current['settings'])),'transactions':history},indent=2));return
    require(args.artifact is not None,'an archive or transaction path is required')
    if args.action.startswith('rollback'):
        require(args.artifact.parent==BASE/'deployments' and re.fullmatch(r'[0-9a-f]{32}\.json',args.artifact.name),
                'deployment journal is not owned by the selected native root')
        protected(args.artifact);record=json.loads(args.artifact.read_text());require(record['schema']==2,'unknown transaction schema; use its recorded manager version')
        ensure_task_root(record['before']['tasks'])
        require(record['phase'] in ('applied','applying','rolling-back','rollback-failed'),'transaction is not recoverable')
        host.check_retained_image(record['before'])
        if record['before']['tasks']:service_selection({k:t['command'] for k,t in record['before']['tasks'].items()},record['before']['optional'],config_values())
        current=host.snapshot(record['app_name'],partial=True);fingerprint=plan_token(current,sha(args.artifact.read_bytes()))
        if args.action=='rollback-plan':print(json.dumps({'expected':fingerprint,'transaction':str(args.artifact),'restore_app':record['app_name'],'settings':'preserved'}));return
        with locks():
            require(plan_token(host.snapshot(record['app_name'],partial=True),sha(args.artifact.read_bytes()))==args.expected,'stale rollback plan')
            record['phase']='rolling-back';atomic(args.artifact,record)
            try:record['recovered']=restore(host,record);record['phase']='rolled-back'
            except BaseException:record['phase']='rollback-failed';atomic(args.artifact,record);raise
            atomic(args.artifact,record)
        print(json.dumps({'phase':record['phase'],'transaction':str(args.artifact)}));return
    meta,files=package(args.artifact,args.sha256)
    if args.action=='inspect':print(json.dumps(meta,indent=2));return
    before=host.snapshot(args.app);compose=before['app'] or (json.loads(args.compose.read_text()) if args.compose else None)
    host.preflight(meta,compose)
    require(before['tasks'] or all(host.unit(n)=='inactive' for n in UNITS),'existing native units require a complete owned task set')
    host.check_retained_image(before)
    if before['tasks']:service_selection({k:t['command'] for k,t in before['tasks'].items()},before['optional'],config_values())
    stock_panel=starts_stock_panel(before)
    fingerprint=plan_token(before,args.sha256,compose)
    if args.action=='plan':
        print(json.dumps({'expected':fingerprint,'version':meta['version'],'image':meta['image'],'image_id':meta['image_id'],'action':'upgrade' if before['tasks'] else 'install','settings':'preserved','led_startup':'stock status' if stock_panel else 'preserve saved behavior','startup_tasks':'discover by owned comments; never fixed IDs'}));return
    with locks():
        require(plan_token(host.snapshot(args.app),args.sha256,compose)==args.expected,'stale installation plan')
        for receipt in (BASE/'uninstalls').glob('*.json'):
            require(json.loads(receipt.read_text())['phase'] not in ('prepared','uninstalling','recovering','recovery-failed'),'recover unfinished uninstall first: '+str(receipt))
        for pending in (BASE/'deployments').glob('*.json'):
            require(json.loads(pending.read_text())['phase'] not in ('applying','rolling-back','rollback-failed'),'recover unfinished transaction first: '+str(pending))
        require(host.unit('ugreen-native-calibration') not in ('active','activating'),'fan calibration is active')
        root=stage(meta,files,args.sha256)
        if stock_panel:
            host.preflight_stock_panel(root/'native/ugreen-nas')
        seed_install_defaults(BASE/'settings',stock_panel)
        # Initial defaults are deliberately retained by fresh-install rollback.
        before['settings']=file_hashes(BASE/'settings')
        target=copy.deepcopy(compose);target['services']['monitor']['image']=meta['image']
        transaction=BASE/'deployments'/(uuid.uuid4().hex+'.json')
        record={'schema':2,'manager_sha256':sha(Path(__file__).read_bytes()),'phase':'prepared','app_name':args.app,'before':before,'release':str(root),'package_sha256':args.sha256,'version':meta['version'],'stock_panel':stock_panel}
        print(json.dumps({'transaction':str(transaction)}),flush=True)
        activate(host,record,transaction,meta,startup(root,meta),target)
        print(json.dumps({'phase':record['phase'],'transaction':str(transaction),'release':str(root)}))

if __name__=='__main__':main()
