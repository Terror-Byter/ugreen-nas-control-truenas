"""Offline archive validation and transaction failure/recovery, without Docker or hardware."""
import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import sys
import tarfile
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

m=runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/manager.py'))

class FakeHost:
    def __init__(self):
        self.state={'app':{'old':True},'tasks':{str(i):{'id':i+40,'comment':c,'type':'COMMAND','when':'POSTINIT','enabled':True,'timeout':90,'command':'old'+str(i)} for i,c in enumerate(m['COMMENTS'])},'settings':{'fan.cfg':'secret-hash'},'tls':{'key':'keep'},'optional':{}}
        self.fail=False;self.stops=0
    def snapshot(self,app):return copy.deepcopy(self.state)
    def check_retained_image(self,state):pass
    def stop(self):self.stops+=1
    def owned_tasks(self,complete=True):
        return m['tasks_by_role'](self.api('initshutdownscript.query'),complete=complete)
    def set_tasks(self,commands):m['Host'].set_tasks(self,commands)
    def start(self,commands,optional=None):pass
    def settle(self):pass
    def app_set(self,app,compose):self.state['app']=copy.deepcopy(compose)
    def health(self,app,compose,commands,expected_image=None):
        if self.fail and compose=={'new':True}:raise RuntimeError('injected candidate health failure')
    def api(self,method,*args):
        if method=='initshutdownscript.query':return list(self.state['tasks'].values())
        if method=='initshutdownscript.create':
            role=str(m['COMMENTS'].index(args[0]['comment']));self.state['tasks'][role]={'id':40+int(role),**args[0]};return self.state['tasks'][role]
        if method=='initshutdownscript.delete':
            self.state['tasks']={k:t for k,t in self.state['tasks'].items() if t['id']!=args[0]};return
        if method=='initshutdownscript.update':
            for task in self.state['tasks'].values():
                if task['id']==args[0]:task.update(args[1]);return
        raise AssertionError(method)

class ReleaseTests(unittest.TestCase):
    def test_fresh_stock_defaults_enable_only_leds_with_white_and_amber(self):
        native = Path(__file__).resolve().parents[1]/'native'
        service = runpy.run_path(str(native/'led-service.py'))
        validate = runpy.run_path(str(native/'led-settings.py'))['validate']
        with tempfile.TemporaryDirectory() as tmp:
            settings = Path(tmp)
            m['seed_install_defaults'](settings, True)
            led = settings/'leds.cfg'
            fan = settings/'fan.cfg'
            self.assertEqual(led.stat().st_mode & 0o777, 0o600)
            self.assertEqual(fan.stat().st_mode & 0o777, 0o600)
            defaults = service['config_values'](led.read_bytes())
            validate(defaults)
            for led_name in ('power','netdev','disk1','disk2','disk3','disk4'):
                self.assertEqual(defaults[led_name+'_color'], '255 255 255')
            self.assertEqual(defaults['disk_error_color'], '255 160 0')
            self.assertEqual(defaults['netdev_status'], 'activity')
            self.assertEqual(defaults['activity_enabled'], '1')
            self.assertEqual(defaults['power_effect'], 'none')
            fan_defaults = service['config_values'](fan.read_bytes())
            self.assertEqual(fan_defaults, {'fan_control':'0','mode':'bios','mqtt_enabled':'0','native_led_enabled':'1'})
            calls = []
            service['reconcile'](lambda *args: calls.append(args), defaults)
            self.assertIn(('daemon','start'), calls)
            self.assertNotIn(('fx','start'), calls)

    def test_only_a_first_install_enables_stock_panel(self):
        fresh = {'app':None,'tasks':{},'settings':{}}
        self.assertTrue(m['starts_stock_panel'](fresh))
        for key,value in [('app',{'existing':True}),('tasks',{'0':'existing'}),
                          ('settings',{'leds.cfg':'saved defaults or user profile'})]:
            self.assertFalse(m['starts_stock_panel']({**fresh,key:value}))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            led = path/'leds.cfg'
            fan = path/'fan.cfg'
            led.write_bytes(b'mode="manual"\nfx_name="rainbow"\nnight_enabled="1"\n')
            fan.write_bytes(b'native_led_enabled="0"\nfan_control="1"\n')
            saved = {f.name:(f.stat().st_ino,f.read_bytes()) for f in (led,fan)}
            m['seed_install_defaults'](path, False)
            self.assertEqual({f.name:(f.stat().st_ino,f.read_bytes()) for f in (led,fan)}, saved)

    def test_retry_checks_retained_stock_defaults_without_touching_custom_settings(self):
        fresh = {'app':None,'tasks':{},'settings':{}}
        with tempfile.TemporaryDirectory() as tmp:
            settings = Path(tmp)
            fan = settings/'fan.cfg'
            fan.write_bytes(m['STOCK_FAN_DEFAULTS'])
            snapshot = lambda: {**fresh, 'settings':m['file_hashes'](settings)}
            self.assertTrue(m['starts_stock_panel'](snapshot()))
            m['seed_install_defaults'](settings, True)
            self.assertTrue(m['starts_stock_panel'](snapshot()))
            led = settings/'leds.cfg'
            led.write_bytes(led.read_bytes()+b'night_enabled="1"\n')
            self.assertFalse(m['starts_stock_panel'](snapshot()))
            m['seed_install_defaults'](settings, False)
            self.assertIn(b'night_enabled="1"', led.read_bytes())
            self.assertEqual(fan.read_bytes(), m['STOCK_FAN_DEFAULTS'])

    def test_power_readback_requires_recent_steady_white(self):
        observed = m['stock_power_observed']
        power = {'mode':'on','brightness':255,'rgb':[255,255,255]}
        sample = {'model':'DXP4800 GT','sample_time':20,'leds':{'power':power}}
        self.assertTrue(observed(sample, 19, 20))
        self.assertFalse(observed(sample, 21, 22))
        self.assertFalse(observed(sample, 19, 36))
        for bad in ({'mode':'blink'},{'brightness':0},{'rgb':[0,0,0]}):
            self.assertFalse(observed({**sample,'leds':{'power':{**power,**bad}}}, 19, 20))
        self.assertFalse(observed({**sample,'leds':None}, 19, 20))

    def test_stock_preflight_only_blocks_competing_led_control(self):
        host = m['Host']()
        other_fan = {'severity':'block','controls':['fan']}
        other_led = {'severity':'block','controls':['led']}
        host.run = lambda args, **kwargs: json.dumps([other_fan])
        host.preflight_stock_panel(Path('/release/ugreen-nas'))
        host.run = lambda args, **kwargs: json.dumps([other_led])
        with self.assertRaisesRegex(ValueError,'already controls'):
            host.preflight_stock_panel(Path('/release/ugreen-nas'))

    def test_first_activation_requires_a_stock_panel_readback_or_rolls_back(self):
        for pass_readback in (True, False):
            with self.subTest(pass_readback=pass_readback), tempfile.TemporaryDirectory() as tmp:
                host = FakeHost()
                host.state.update(app=None,tasks={},tls={})
                before = host.snapshot('test')
                calls = []
                def start(commands, optional):
                    calls.append('start')
                    self.assertIsNone(optional)
                    host.state['optional'][m['LED_UNIT']] = 'active'
                def stop():
                    host.state['optional'] = {}
                def verify(since):
                    self.assertEqual(host.state['optional'][m['LED_UNIT']], 'active')
                    calls.append('readback')
                    if not pass_readback:
                        raise RuntimeError('readback failed')
                host.start,host.stop,host.verify_stock_panel = start,stop,verify
                record = {'before':before,'app_name':'test','stock_panel':True}
                path = Path(tmp)/'transaction.json'
                commands = dict.fromkeys(map(str,range(4)),'new')
                if pass_readback:
                    m['activate'](host,record,path,{},commands,{'new':True})
                    self.assertEqual(record['phase'], 'applied')
                else:
                    with self.assertRaisesRegex(RuntimeError,'readback failed'):
                        m['activate'](host,record,path,{},commands,{'new':True})
                    self.assertEqual(record['phase'], 'rolled-back')
                    self.assertEqual(host.state,before)
                self.assertEqual(calls, ['start','readback'])

    def test_plan_apply_retries_stock_readback_after_rolled_back_install(self):
        main = m['main']
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            host = FakeHost()
            host.state.update(app=None,tasks={},tls={})
            host.snapshot = lambda app: {**copy.deepcopy(host.state),
                                         'settings':m['file_hashes'](root/'settings')}
            host.preflight = lambda *args: None
            host.unit = lambda _: 'inactive'
            flags = {'conflict':True, 'readback':False}
            checks = []
            def conflict(path):
                checks.append('conflict')
                if flags['conflict']:
                    raise ValueError('another LED controller is active')
            def readback(since):
                checks.append('readback')
                if not flags['readback']:
                    raise RuntimeError('no white power')
            host.preflight_stock_panel = conflict
            host.verify_stock_panel = readback
            meta = {'version':'fixture','image':'fixture:1','image_id':'sha256:'+'0'*64}
            compose = root/'compose.json'
            compose.write_text('{"services":{"monitor":{"image":"old"}}}')
            @contextlib.contextmanager
            def locks():
                (root/'settings').mkdir(exist_ok=True)
                yield
            replacement = {'BASE':root,'Host':lambda:host,'package':lambda *args:(meta,{}),
                           'stage':lambda *args:root/'release-fixture',
                           'startup':lambda *args:dict.fromkeys(map(str,range(4)),'start'),
                           'locks':locks}
            def invoke(action, *rest):
                out = io.StringIO()
                args = ['manager.py',action,'bundle.tgz','--sha256','0'*64,'--compose',str(compose),*rest]
                with patch.object(sys,'argv',args), contextlib.redirect_stdout(out):
                    main()
                return [json.loads(line) for line in out.getvalue().splitlines()]
            with patch.dict(main.__globals__,replacement):
                plan, = invoke('plan')
                self.assertEqual(plan['led_startup'],'stock status')
                self.assertFalse((root/'settings').exists())
                with self.assertRaisesRegex(ValueError,'another LED controller'):
                    invoke('apply','--expected',plan['expected'])
                self.assertEqual(m['file_hashes'](root/'settings'),{})
                flags['conflict'] = False
                with self.assertRaisesRegex(RuntimeError,'no white power'):
                    invoke('apply','--expected',plan['expected'])
                self.assertIsNone(host.state['app'])
                self.assertEqual(host.state['tasks'],{})
                flags['readback'] = True
                retry, = invoke('plan')
                self.assertEqual(retry['led_startup'],'stock status')
                self.assertNotEqual(retry['expected'],plan['expected'])
                with self.assertRaisesRegex(ValueError,'stale installation plan'):
                    invoke('apply','--expected',plan['expected'])
                _, result = invoke('apply','--expected',retry['expected'])
                self.assertEqual(result['phase'],'applied')
                self.assertEqual(checks,['conflict','conflict','readback','conflict','readback'])

    def test_alternate_pool_prepared_compose_install_and_rollback(self):
        tools = Path(__file__).resolve().parents[1]/'release'
        prepare = runpy.run_path(str(tools/'prepare.py'))
        main = m['main']
        with tempfile.TemporaryDirectory() as tmp:
            pool = Path(tmp)/'Science-Pool'
            pool.mkdir()
            selected, legacy, data = pool/'native', Path(tmp)/'legacy', pool/'dashboard'
            (data/'config').mkdir(parents=True)
            (data/'logs').mkdir()
            for name in ('tls.crt','tls.key','users.htpasswd'):
                (data/'config'/name).write_text('fixture '+name)
            config_before = m['file_hashes'](data/'config')
            identity = 'sha256:'+'0'*64
            image = 'fixture:candidate'
            prepare_compose = prepare['compose'](data,image,'nas.example',38443,selected)
            compose = data/'compose.json'
            compose.write_text(json.dumps(prepare_compose))
            names = ('native/start-telemetry.sh','native/start-panel.sh','native/start-inventory.sh',
                     'native/gt-tach','native/panel.py','native/read-inventory.py','native/ugreen-nas',
                     'native/passive_history.py','admin/bootstrap.py')
            files = {name:f'fixture {name}'.encode() for name in names}
            meta = {'version':'fixture','image':image,'image_id':identity,'model':'DXP4800 GT',
                    'truenas':'25.10','files':{name:m['sha'](value) for name,value in files.items()}}
            fake = FakeHost()
            fake.state.update(app=None,tasks={},tls={})
            host = m['Host']()
            optional = dict.fromkeys(m['OPTIONAL'],'inactive')
            log = []
            def api(method, *args, **kwargs):
                if method == 'app.query':return [{'id':'ugreen-nas-monitor'}] if fake.state['app'] else []
                if method == 'app.config':return copy.deepcopy(fake.state['app'])
                if method == 'app.create':
                    fake.state['app'] = copy.deepcopy(args[0]['custom_compose_config'])
                    return
                if method == 'app.delete':
                    self.assertEqual(args[1],{'remove_images':False,'remove_ix_volumes':False})
                    fake.state['app'] = None
                    return
                if method == 'system.version':return 'TrueNAS-25.10.8'
                return fake.api(method,*args)
            def run(args, **kwargs):
                if args[:3] == ['docker','image','inspect']:
                    return json.dumps([{'Id':identity,'Architecture':'amd64'}])
                if args[:2] == ['docker','inspect']:
                    return json.dumps([{'Image':identity}])
                if args[:2] == ['systemctl','list-jobs']:return ''
                raise AssertionError(args)
            def stop():
                optional.update(dict.fromkeys(optional,'inactive'))
            def start(commands, flags):
                self.assertIsNone(flags)
                self.assertEqual(list(commands),['0','1','2','3'])
                self.assertTrue(all(str(selected) in command for command in commands.values()))
                optional[m['LED_UNIT']] = 'active'
            def verify(_):
                self.assertEqual(optional[m['LED_UNIT']],'active')
                log.append('verified white power')
            @contextlib.contextmanager
            def host_lock():
                log.append('host lock')
                yield
            host.api,host.run,host.unit = api,run,lambda name:optional.get(name,'inactive')
            host.stop,host.start,host.settle = stop,start,lambda:None
            host.preflight_stock_panel,host.verify_stock_panel = lambda path: self.assertTrue(path.is_file()),verify
            host.health = lambda *args:None
            real_read_text = Path.read_text
            def read_text(path, *args, **kwargs):
                if str(path) == '/sys/class/dmi/id/product_name':return 'DXP4800 GT'
                return real_read_text(path,*args,**kwargs)
            def invoke(action, *rest, root=selected):
                out = io.StringIO()
                args = ['manager.py',action,*map(str,rest),'--native-root',str(root)]
                with patch.object(sys,'argv',args), contextlib.redirect_stdout(out):
                    main()
                return [json.loads(line) for line in out.getvalue().splitlines()]
            with patch.dict(main.__globals__, BASE=legacy, Host=lambda:host, package=lambda *args:(meta,files),
                            validate_native_root=Path, protected=lambda _:None, exclusive_host_operation=host_lock), \
                    patch.object(Path,'read_text',read_text), patch('os.geteuid',return_value=0):
                install = ('fixture.tar.gz','--sha256','1'*64,'--compose',compose)
                plan, = invoke('plan',*install)
                self.assertEqual(plan['led_startup'],'stock status')
                self.assertFalse(selected.exists())
                _, applied = invoke('apply',*install,'--expected',plan['expected'])
                journal = Path(applied['transaction'])
                self.assertEqual(journal.parent,selected/'deployments')
                with m['configured_native_root'](str(selected)):
                    self.assertEqual(host.snapshot('ugreen-nas-monitor')['tls'],config_before)
                saved = m['file_hashes'](selected/'settings')
                self.assertEqual(len(saved),2)
                with self.assertRaisesRegex(ValueError,'another root'):
                    invoke('status',root=legacy)
                with self.assertRaisesRegex(ValueError,'journal is not owned'):
                    invoke('rollback-plan',journal,root=legacy)
                rollback, = invoke('rollback-plan',journal)
                result, = invoke('rollback',journal,'--expected',rollback['expected'])
                self.assertEqual(result['phase'],'rolled-back')
                self.assertFalse(fake.state['tasks'])
                self.assertIsNone(fake.state['app'])
                self.assertEqual(m['file_hashes'](selected/'settings'),saved)
                self.assertEqual(m['file_hashes'](data/'config'),config_before)
                self.assertFalse(legacy.exists())
                self.assertEqual(log,['host lock','verified white power','host lock'])

    def test_selected_root_is_checked_and_scoped(self):
        root = '/mnt/Science-Pool/Apps/NAS-Control/native'
        verify = m['validate_native_root']
        with patch.dict(verify.__globals__, protected=lambda path:None):
            with m['configured_native_root'](root) as selected:
                self.assertEqual(selected,Path(root))
                check = m['ensure_task_root']
                bundle = '/release-'+'a'*24
                command = "exec python3 -I -c 'fixture' "
                check({'0':{'command':command+root+bundle+'/native'}})
                check({'0':{'command':command+root+'/native-release.a3mowi5f'}})
                check({'3':{'command':command+root+'/admin-release.ok8b_eba/bootstrap.py '
                            +root+'/native-release.w8j6urwc '+root+'/settings digest'}})
                for foreign in ('/mnt/services/ugreen-native'+bundle+'/native',
                                root+'/../other'+bundle+'/native',root+'-other'+bundle+'/native',
                                root+'/Nested/native'+bundle+'/native'):
                    with self.subTest(foreign=foreign), self.assertRaisesRegex(ValueError,'another root'):
                        check({'0':{'command':command+foreign}})
                for foreign in (root+'/Nested/settings','/mnt/services/ugreen-native/settings'):
                    with self.subTest(settings=foreign), self.assertRaisesRegex(ValueError,'another root'):
                        check({'2':{'command':command+root+bundle+'/native tach cli history '+foreign}})
                    with self.subTest(settings=foreign), self.assertRaisesRegex(ValueError,'another root'):
                        check({'3':{'command':command+root+bundle+'/admin/bootstrap.py '
                                    +root+bundle+'/native '+foreign+' digest'}})
            self.assertEqual(m['ensure_task_root'].__globals__['BASE'],m['BASE'])
            for unsafe in ('/mnt','/mnt/Pool','/tmp/native','/mnt/Pool/../native',
                           '/mnt/Pool/with spaces','/mnt/Pool//native','/mnt/Pool/native/'):
                with self.subTest(unsafe=unsafe), self.assertRaisesRegex(ValueError,'below /mnt'):
                    verify(unsafe)

    def test_rollback_refuses_journals_in_another_root_before_host_io(self):
        main = m['main']
        selected = '/mnt/Science-Pool/Apps/NAS-Control/native'
        journal = '/mnt/services/ugreen-native/deployments/'+'1'*32+'.json'
        with patch.dict(main.__globals__,validate_native_root=Path,Host=lambda:object()), \
                patch.object(sys,'argv',['manager.py','rollback-plan',journal,'--native-root',selected]), \
                self.assertRaisesRegex(ValueError,'not owned'):
            main()

    def test_host_lock_serializes_all_roots_and_rejects_unsafe_files(self):
        lock = m['exclusive_host_operation']
        actual = os.fstat
        def root_owned(fd):
            value = actual(fd)
            return SimpleNamespace(st_uid=0,st_mode=value.st_mode,st_nlink=value.st_nlink)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'host.lock'
            with patch.dict(lock.__wrapped__.__globals__,HOST_LOCK=path,protected=lambda _:None), \
                    patch('os.fstat',side_effect=root_owned):
                with lock():
                    with self.assertRaisesRegex(RuntimeError,'another native host operation'), lock():
                        self.fail('host lock allowed concurrent operation')
                with lock():
                    self.assertTrue(path.is_file())
                path.chmod(0o644)
                with self.assertRaisesRegex(ValueError,'unsafe native host lock'), lock():
                    self.fail('host lock accepted open permissions')
                path.unlink()
                path.symlink_to(Path(directory)/'unrelated')
                with self.assertRaises(OSError), lock():
                    self.fail('host lock followed a symlink')

    def test_stopped_led_unit_is_collected_only_after_dependent_hooks_stop(self):
        led='ugreen-native-led.service'
        hook='ugreen-native-shutdown-led.service'
        for fragment in (f'/run/systemd/transient/{led}',f'/etc/systemd/system/{led}'):
            with self.subTest(fragment=fragment):
                host=m['Host']()
                calls=[]
                def systemctl(argv,**_):
                    verb,name=argv[1:3]; calls.append((verb,name))
                    if verb=='show':
                        fields={'LoadState':'loaded' if name in (led,hook) else 'not-found',
                                'ActiveState':'failed' if name==led else 'inactive',
                                'FragmentPath':fragment}
                        return fields[argv[4]]
                    return ''
                host.run=systemctl
                with patch.object(Path,'exists',return_value=False):
                    if fragment.startswith('/run/'):
                        host.stop()
                        self.assertLess(calls.index(('stop',hook)),calls.index(('reset-failed',led)))
                    else:
                        with self.assertRaisesRegex(ValueError,'non-transient'):
                            host.stop()
                        self.assertNotIn(('reset-failed',led),calls)

    def test_failed_upgrade_restores_tasks_app_and_keeps_settings(self):
        for fail in (False,True):
            host=FakeHost();host.fail=fail;before=host.snapshot('test')
            with tempfile.TemporaryDirectory() as tmp:
                path=Path(tmp)/'journal.json';record={'schema':2,'phase':'prepared','app_name':'test','before':before}
                commands={str(i):'new'+str(i) for i in range(4)}
                if fail:
                    with self.assertRaisesRegex(RuntimeError,'injected'):m['activate'](host,record,path,{},commands,{'new':True})
                    self.assertEqual(host.state,before);self.assertEqual(json.loads(path.read_text())['phase'],'rolled-back')
                else:
                    m['activate'](host,record,path,{},commands,{'new':True})
                    self.assertEqual(record['phase'],'applied')
                    self.assertEqual(host.state['settings'],before['settings'])
                    m['restore'](host,record);self.assertEqual(host.state,before)
    def test_journal_failure_before_mutation_leaves_services_running(self):
        host=FakeHost();before=host.snapshot('test');real=m['atomic'];writes=0
        def full(path,value):
            nonlocal writes
            writes+=1
            if writes>=2:raise OSError('disk full')
            real(path,value)
        with tempfile.TemporaryDirectory() as tmp:
            record={'schema':2,'phase':'prepared','app_name':'test','before':before}
            with patch.dict(m['activate'].__globals__,{'atomic':full}):
                with self.assertRaises(OSError):m['activate'](host,record,Path(tmp)/'journal.json',{}, {},{'new':True})
            self.assertEqual(host.stops,0);self.assertEqual(host.state,before)

    def test_full_journal_disk_still_restores_previous_runtime(self):
        host=FakeHost();before=host.snapshot('test');real=m['atomic'];writes=0
        def full(path,value):
            nonlocal writes
            writes+=1
            if writes>=3:raise OSError('disk full')
            real(path,value)
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'journal.json';record={'schema':2,'phase':'prepared','app_name':'test','before':before}
            with patch.dict(m['activate'].__globals__,{'atomic':full}):
                with self.assertRaisesRegex(OSError,'disk full'):m['activate'](host,record,path,{},dict.fromkeys(map(str,range(4)),'new'),{'new':True})
            self.assertEqual(host.state,before)
            self.assertEqual(json.loads(path.read_text())['phase'],'applying')

    def test_fresh_install_rollback_removes_only_created_app_and_tasks(self):
        host=FakeHost();host.state.update(app=None,tasks={},tls={});before=host.snapshot('test')
        with tempfile.TemporaryDirectory() as tmp:
            record={'schema':2,'phase':'prepared','app_name':'test','before':before}
            m['activate'](host,record,Path(tmp)/'journal.json',{},dict.fromkeys(map(str,range(4)),'new'),{'new':True})
            self.assertEqual(len(host.state['tasks']),4)
            m['restore'](host,record);self.assertEqual(host.state,before)

    def test_partial_task_mutation_can_be_recovered(self):
        host=FakeHost();before=host.snapshot('test');host.state['tasks']['0']['command']='interrupted'
        m['restore'](host,{'before':before,'app_name':'test'});self.assertEqual(host.state,before)
    def test_rollback_checks_saved_task_identity_before_stopping_services(self):
        host = FakeHost()
        before = host.snapshot('test')
        host.state['tasks']['0']['id'] = 99
        changed = host.snapshot('test')
        with self.assertRaisesRegex(ValueError, 'owned task was removed externally'):
            m['restore'](host, {'before': before, 'app_name': 'test'})
        self.assertEqual(host.stops, 0)
        self.assertEqual(host.state, changed)

    def test_untagged_startup_task_does_not_break_owned_task_lookup(self):
        owned = FakeHost().state['tasks']
        untagged = {'id': 100, 'type': 'SCRIPT', 'when': 'POSTINIT'}
        self.assertEqual(m['tasks_by_role']([untagged, *owned.values()]), owned)

    def test_owned_tasks_must_have_distinct_numeric_ids(self):
        tasks = list(FakeHost().state['tasks'].values())
        tasks[1]['id'] = tasks[0]['id']
        with self.assertRaisesRegex(ValueError, 'invalid or duplicate owned task id'):
            m['tasks_by_role'](tasks)
        del tasks[1]['id']
        with self.assertRaisesRegex(ValueError, 'invalid or duplicate owned task id'):
            m['tasks_by_role'](tasks)

    def test_duplicate_owned_tasks_refused(self):
        tasks=list(FakeHost().state['tasks'].values())
        with self.assertRaises(ValueError):m['tasks_by_role'](tasks+[tasks[0]])
        with self.assertRaises(ValueError):m['tasks_by_role'](tasks[:2])
        self.assertEqual(len(m['tasks_by_role'](tasks[:2],complete=False)),2)
    def test_archives_reject_traversal_links_duplicates_and_bad_hashes(self):
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'release.tar.gz'
            for names,kind in [(['../bad'],'file'),(['release.json','release.json'],'file'),(['release.json'],'link')]:
                with tarfile.open(path,'w:gz') as a:
                    for name in names:
                        entry=tarfile.TarInfo(name);entry.size=2
                        if kind=='link':entry.type=tarfile.SYMTYPE;entry.linkname='/etc/passwd'
                        a.addfile(entry,io.BytesIO(b'{}'))
                digest=hashlib.sha256(path.read_bytes()).hexdigest()
                with self.assertRaises(ValueError):m['package'](path,digest)
                with self.assertRaises(ValueError):m['package'](path,'0'*64)
    def test_native_archive_is_reproducible_across_names_and_input_metadata(self):
        pack = runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/pack.py'))
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bundles = []
            for index, dirname in enumerate(('first source','second source')):
                native = root/dirname
                native.mkdir()
                for name in ('gt-tach','ugreen-nas'):
                    source = native/name
                    # Minimal synthetic header: only pack/unpack validation, never executable.
                    source.write_bytes(b'\x7fELF\x02\x01' + bytes(12) + b'\x3e\x00' + name.encode())
                    source.chmod(0o600 if index else 0o700)
                    os.utime(source,(100 + index,200 + index))
                (native/'unexpected-secret.txt').write_text('not part of the release manifest')
                path = root/(dirname+'.tgz')
                cmd = ['pack.py','--native-dir',str(native),'--version','test-1',
                       '--image','fixture:1','--image-id','sha256:'+'0'*64,'--output',str(path)]
                captured = io.StringIO()
                with patch.object(sys,'argv',cmd), contextlib.redirect_stdout(captured):
                    pack['main']()
                result = json.loads(captured.getvalue())
                self.assertEqual(result['sha256'], hashlib.sha256(path.read_bytes()).hexdigest())
                meta, files = m['package'](path,result['sha256'])
                self.assertEqual(meta['image_id'],'sha256:'+'0'*64)
                self.assertEqual(set(files), {'native/'+x for x in m['NATIVE']} | {'admin/'+x for x in m['ADMIN']})
                with tarfile.open(path,'r:gz') as archive:
                    for entry in archive.getmembers():
                        self.assertTrue(entry.isfile())
                        self.assertEqual((entry.mtime,entry.uid,entry.gid,entry.mode),(0,0,0,0o400))
                bundles.append(path.read_bytes())
            self.assertEqual(bundles[0],bundles[1])

    def test_image_archive_may_include_untagged_images(self):
        pack = runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/pack.py'))
        selected = {'Config':'config.json','RepoTags':['fixture:ver'],'Layers':[]}
        untagged = {'Config':'untagged.json','RepoTags':None,'Layers':[]}
        config = b'{"architecture":"amd64","os":"linux"}'
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)/'image.tar'
            for rows in ([untagged, selected], [untagged, selected, selected]):
                with tarfile.open(path, 'w') as archive:
                    for name, data in [('manifest.json',json.dumps(rows).encode()),('config.json',config),('untagged.json',config)]:
                        member = tarfile.TarInfo(name)
                        member.size = len(data)
                        archive.addfile(member, io.BytesIO(data))
                if len(rows) == 2:
                    self.assertEqual(pack['image_identity'](path, 'fixture:ver'), 'sha256:' + hashlib.sha256(config).hexdigest())
                else:
                    with self.assertRaisesRegex(ValueError, 'selected tag exactly once'):
                        pack['image_identity'](path, 'fixture:ver')

    def test_retagged_previous_image_is_refused(self):
        host=m['Host']();host.image_id=lambda _: 'changed'
        with self.assertRaisesRegex(ValueError,'image tag changed'):
            host.check_retained_image({'app':{'services':{'monitor':{'image':'old-tag'}}},'image_id':'original'})

    def test_runtime_selection_does_not_start_stopped_enabled_services(self):
        with tempfile.TemporaryDirectory() as tmp:
            script=Path(tmp)/'bootstrap.py';script.write_text('# --start-services')
            command='exec python -I -c code '+str(script)
            result=m['service_selection']({'3':command},{'ugreen-native-led':'inactive'},{'native_led_enabled':'1'})
            self.assertTrue(result['3'].endswith('--start-services'))
            script.write_text('# legacy')
            with self.assertRaisesRegex(ValueError,'legacy'):m['service_selection']({'3':command},{'ugreen-native-led':'inactive'},{'native_led_enabled':'1'})
            with self.assertRaisesRegex(ValueError,'disabled'):m['service_selection']({'3':command},{'ugreen-native-led':'active'},{'native_led_enabled':'0'})

    def test_plan_binds_artifact_and_configuration(self):
        token=m['plan_token']({'settings':'a'},'package-a',{'port':1})
        self.assertNotEqual(token,m['plan_token']({'settings':'a'},'package-b',{'port':1}))
        self.assertNotEqual(token,m['plan_token']({'settings':'b'},'package-a',{'port':1}))
        self.assertNotEqual(token,m['plan_token']({'settings':'a'},'package-a',{'port':2}))

    def test_midclt_string_and_json_results(self):
        host=m['Host']();host.run=lambda *a,**kw:'TrueNAS-25.10.8\n'
        self.assertEqual(host.api('system.version'),'TrueNAS-25.10.8')
        host.run=lambda *a,**kw:'[]\n'
        self.assertEqual(host.api('app.query'),[])
        host.run=lambda *a,**kw:''
        self.assertIsNone(host.api('initshutdownscript.delete',42))
        host.run=lambda *a,**kw:'True\n'
        self.assertIs(host.api('initshutdownscript.delete',42),True)

    def test_app_removal_explicitly_preserves_images_and_volumes(self):
        host=m['Host']();calls=[]
        def api(method,*args,**kwargs):
            calls.append((method,args,kwargs))
            return [{'id':'fixture'}] if method=='app.query' else None
        host.api=api;host.app_set('fixture',None)
        self.assertIn(('app.delete',('fixture',{'remove_images':False,'remove_ix_volumes':False}),{'job':True}),calls)

    def test_empty_task_set_is_fresh_install(self):self.assertEqual(m['tasks_by_role']([]),{})

if __name__=='__main__':unittest.main()
