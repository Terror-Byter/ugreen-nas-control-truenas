"""Release assets and uninstall/recovery without real Docker, services or hardware."""
import contextlib
import copy
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

x=runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/lifecycle.py'));m=x['m']
IMAGE='sha256:'+'a'*64;OLD='sha256:'+'b'*64

class Host:
    def __init__(self,base):
        self.base=base;self.apps={'monitor':{'services':{'monitor':{'image':'ugreen-nas-control-truenas:current'}}}};self.tags={'ugreen-nas-control-truenas:current':IMAGE,'ugreen-nas-control-truenas:old':OLD}
        native=str(base/'native-release.fixture'); admin=str(base/'admin-release.fixture/bootstrap.py')
        commands=['exec python3 -I -c fixture '+native]*3 + [f'exec python3 -I -c fixture {admin} {native} {base}/settings hash']
        self.tasks={str(i):{'id':i+1,'comment':c,'command':commands[i],'type':'COMMAND','when':'POSTINIT','enabled':True,'timeout':90} for i,c in enumerate(m['COMMENTS'])}
        self.containers=[];self.next_id=40;self.removed=[];self.stop_count=0;self.fail_delete=False;self.fail_create=False;self.fail_create_after=None
    def image_id(self,tag):
        if tag not in self.tags:raise subprocess.CalledProcessError(1,['inspect'])
        return self.tags[tag]
    def api(self,method,*args):
        if method=='app.query':return [{'id':a} for a in self.apps]
        if method=='app.config':return copy.deepcopy(self.apps[args[0]])
        if method=='initshutdownscript.query':return copy.deepcopy(list(self.tasks.values()))
        if method=='initshutdownscript.delete':
            if self.fail_delete:self.fail_delete=False;raise RuntimeError('injected delete failure')
            self.tasks={k:t for k,t in self.tasks.items() if t['id']!=args[0]};return True
        if method=='initshutdownscript.create':
            if self.fail_create or self.fail_create_after==len(self.tasks):raise RuntimeError('injected create failure')
            self.next_id+=1;t={'id':self.next_id,**args[0]};self.tasks[str(m['COMMENTS'].index(t['comment']))]=t;return copy.deepcopy(t)
        if method=='initshutdownscript.update':
            for task in self.tasks.values():
                if task['id']==args[0]:task.update(args[1]);return task
        raise AssertionError(method)
    def owned_tasks(self,complete=True):
        return m['Host'].owned_tasks(self,complete=complete)
    def run(self,args,**kwargs):
        if args[:3]==['docker','ps','-aq']:return '\n'.join(c['Id'] for c in self.containers)
        if args[:2]==['docker','inspect']:return json.dumps(self.containers)
        if args[:3]==['docker','image','rm']:self.removed.append(args[3]);del self.tags[args[3]];return ''
        raise AssertionError(args)
    def snapshot(self,app,partial=False):
        config=copy.deepcopy(self.apps.get(app));return {'app':config,'image_id':self.image_id(config['services']['monitor']['image']) if config else None,'tasks':copy.deepcopy(self.tasks),'settings':{'fan.cfg':'hash'},'tls':m['file_hashes'](self.base/'config') if config else {},'optional':{}}
    def config_dir(self,config):return self.base/'config'
    def check_retained_image(self,state):
        if state['app']:x['require'](self.image_id(state['app']['services']['monitor']['image'])==state['image_id'],'retagged image')
    def stop(self):self.stop_count+=1
    def unit(self,n):return 'inactive'
    def start(self,*args):pass
    def settle(self):pass
    def health(self,*args):pass
    def app_set(self,app,compose):
        if compose is None:self.apps.pop(app,None)
        else:self.apps[app]=copy.deepcopy(compose)

class LifecycleTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory();self.addCleanup(temp.cleanup);self.base=Path(temp.name);(self.base/'config').mkdir();(self.base/'config/tls.key').write_text('private')
        self.host=Host(self.base)
        for target,values in [(x['assets_plan'].__globals__,{'BASE':self.base,'remove_extension':lambda host:None}),(m,{'protected':lambda p:None,'service_selection':lambda *a:None}),(m['rebound_task_id'].__globals__,{'BASE':self.base,'protected':lambda p:None})]:
            p=patch.dict(target,values);p.start();self.addCleanup(p.stop)
    def test_lifecycle_cli_shares_selected_root_and_host_lock_with_helpers(self):
        main=x['main']
        selected=self.base/'Other-Pool'/'native'
        selected.parent.mkdir()
        calls=[]
        @contextlib.contextmanager
        def lock():
            calls.append('host-lock')
            yield
        @contextlib.contextmanager
        def release_root(value):
            self.assertEqual(value,str(selected))
            with patch.dict(m['ensure_task_root'].__globals__,BASE=selected):
                yield selected
        def fake_host():
            self.assertEqual(m['ensure_task_root'].__globals__['BASE'],selected)
            self.assertEqual(x['journals'].__globals__['BASE'],selected)
            self.assertEqual(x['support']['maintenance_lock'].__wrapped__.__globals__['BASE'],selected)
            return self.host
        out=io.StringIO()
        with patch.dict(m, configured_native_root=release_root, exclusive_host_operation=lock, Host=fake_host), \
                patch('os.geteuid',return_value=0), \
                patch.object(sys,'argv',['lifecycle.py','status','--app','monitor','--native-root',str(selected)]), \
                contextlib.redirect_stdout(out):
            main()
        self.assertTrue(json.loads(out.getvalue())['installed'])
        self.assertEqual(calls,['host-lock'])
        self.assertTrue((selected/'.release.lock').exists())
        self.assertFalse((self.base/'.release.lock').exists())
        self.assertEqual(x['journals'].__globals__['BASE'],self.base)

    def export(self,name,tag,marker):
        import io,tarfile,hashlib
        directory=self.base/'image-exports';directory.mkdir(exist_ok=True);path=directory/name
        config=json.dumps({'architecture':'amd64','os':'linux','marker':marker}).encode();identity='sha256:'+hashlib.sha256(config).hexdigest()
        with tarfile.open(path,'w:gz') as archive:
            for n,data in [('config.json',config),('manifest.json',json.dumps([{'Config':'config.json','RepoTags':[tag],'Layers':[]}]).encode())]:
                item=tarfile.TarInfo(n);item.size=len(data);archive.addfile(item,io.BytesIO(data))
        x['register_export'](path,tag,identity);return path,identity
    def test_export_cleanup_preserves_reload_and_unknown_files(self):
        tag='ugreen-nas-control-truenas:current'
        old,identity=self.export('old.tar.gz',tag,'same');new,_=self.export('new.tar.gz',tag,'same');self.host.tags[tag]=identity
        unknown=self.base/'image-exports/unregistered.tar.gz';unknown.write_text('not registered')
        plan=x['exports_plan'](self.host,1);self.assertEqual([r['path'] for r in plan['remove']],[str(old)])
        x['exports_apply'](self.host,1,plan['expected']);self.assertFalse(old.exists())
        plan=x['exports_plan'](self.host,1);x['exports_apply'](self.host,1,plan['expected'],purge=True)
        self.assertTrue(new.exists());self.assertTrue(unknown.exists());self.assertFalse((self.base/'retired-image-exports/old.tar.gz').exists())
    def test_export_mutation_stale_plan_and_explicit_reference(self):
        old,identity=self.export('old.tar.gz','ugreen-nas-control-truenas:old','old');self.export('new.tar.gz','ugreen-nas-control-truenas:new','new')
        plan=x['exports_plan'](self.host,1)
        m['atomic'](self.base/'deployments/reference.json',{'phase':'applied','archive':str(old)})
        with self.assertRaises(ValueError):x['exports_apply'](self.host,1,plan['expected'])
        self.assertFalse(x['exports_plan'](self.host,1)['remove'])
        old.write_bytes(b'changed')
        with self.assertRaises(ValueError):x['exports_plan'](self.host,1)
    def test_export_identity_paths_and_stopped_container(self):
        old,identity=self.export('old.tar.gz','ugreen-nas-control-truenas:old','old');self.export('new.tar.gz','ugreen-nas-control-truenas:new','new')
        with self.assertRaises(ValueError):x['register_export'](old,'ugreen-nas-control-truenas:old',IMAGE)
        with self.assertRaises(ValueError):x['register_export'](self.base/'outside.tar.gz','ugreen-nas-control-truenas:old',identity)
        self.host.containers=[{'Id':'stopped','Image':identity}]
        self.assertFalse(x['exports_plan'](self.host,1)['remove'])

    def register(self):
        x['register_image'](self.host,'ugreen-nas-control-truenas:current',IMAGE);x['register_image'](self.host,'ugreen-nas-control-truenas:old',OLD)
    def test_only_registered_unreferenced_tags_removed(self):
        self.register();self.host.tags['unrelated:keep']='sha256:'+'c'*64
        plan=x['assets_plan'](self.host,1);self.assertEqual(plan['remove_images'],[{'tag':'ugreen-nas-control-truenas:old','image_id':OLD}])
        x['assets_apply'](self.host,1,plan['expected'],purge=True)
        self.assertEqual(self.host.removed,['ugreen-nas-control-truenas:old']);self.assertIn('unrelated:keep',self.host.tags)
    def test_stopped_container_and_different_app_tag_protect_identity(self):
        self.register();self.host.containers=[{'Id':'stopped','Image':OLD}];self.assertFalse(x['assets_plan'](self.host,1)['remove_images'])
        self.host.containers=[];self.host.tags['alias:other']=OLD;self.host.apps['other']={'services':{'test':{'image':'alias:other'}}}
        self.assertFalse(x['assets_plan'](self.host,1)['remove_images'])
    def test_recovery_journal_protects_image(self):
        self.register();m['atomic'](self.base/'uninstalls/test.json',{'phase':'uninstalled','before':{'image_id':OLD}})
        self.assertFalse(x['assets_plan'](self.host,1)['remove_images'])
    def test_stale_plan_retagging_and_non_ugreen_registration_refused(self):
        self.register();plan=x['assets_plan'](self.host,1);self.host.containers=[{'Id':'new','Image':OLD}]
        with self.assertRaises(ValueError):x['assets_apply'](self.host,1,plan['expected'],purge=True)
        self.assertFalse(self.host.removed)
        self.host.tags['ugreen-nas-control-truenas:old']=IMAGE
        with self.assertRaises(ValueError):x['assets_plan'](self.host,1)
        with self.assertRaises(ValueError):x['register_image'](self.host,'unrelated:tag',OLD)
    def test_packages_quarantine_purge_and_rollback_pin(self):
        (self.base/'packages').mkdir();paths=[self.base/'packages'/f'{n}.tar.gz' for n in range(3)]
        for n,p in enumerate(paths):p.write_bytes(str(n).encode());os.utime(p,(1000+n,1000+n))
        parser=lambda path,digest:({'image':'ugreen-nas-control-truenas:current','image_id':IMAGE},{})
        with patch.dict(m,{'package':parser}):
            m['atomic'](self.base/'deployments/pin.json',{'phase':'applied','package_sha256':x['sha'](b'0')})
            plan=x['assets_plan'](self.host,1);self.assertEqual([r['path'] for r in plan['remove_packages']],[str(paths[1])])
            x['assets_apply'](self.host,1,plan['expected']);self.assertFalse(paths[1].exists())
            plan=x['assets_plan'](self.host,1);x['assets_apply'](self.host,1,plan['expected'],purge=True)
            self.assertTrue(paths[0].exists() and paths[2].exists());self.assertFalse((self.base/'retired-packages/1.tar.gz').exists())
    def test_uninstall_then_recover_rebinds_ids_and_old_rollback_works(self):
        before=self.host.snapshot('monitor');plan=x['uninstall_plan'](self.host,'monitor');result=x['uninstall'](self.host,'monitor',plan['expected'])
        self.assertEqual(self.host.apps,{});self.assertEqual(self.host.tasks,{})
        journal=Path(result['transaction']);plan=x['recovery_plan'](self.host,journal);x['recover'](self.host,journal,plan['expected'])
        self.assertNotEqual(self.host.tasks['0']['id'],before['tasks']['0']['id'])
        m['restore'](self.host,{'before':before,'app_name':'monitor'})
        self.assertEqual(self.host.apps['monitor'],before['app']);self.assertEqual(self.host.tasks['0']['command'],before['tasks']['0']['command'])
    def test_task_mapping_handles_overlapping_and_reused_numeric_ids(self):
        before=self.host.snapshot('monitor');self.host.next_id=1
        plan=x['uninstall_plan'](self.host,'monitor');result=x['uninstall'](self.host,'monitor',plan['expected']);x['recover'](self.host,Path(result['transaction']))
        m['restore'](self.host,{'before':before,'app_name':'monitor'})
        self.host.next_id=0
        plan=x['uninstall_plan'](self.host,'monitor');result=x['uninstall'](self.host,'monitor',plan['expected']);x['recover'](self.host,Path(result['transaction']))
        m['restore'](self.host,{'before':before,'app_name':'monitor'})
        self.assertEqual(self.host.tasks,before['tasks'])

    def test_delete_failure_automatically_restores_original_installation(self):
        before=self.host.snapshot('monitor');plan=x['uninstall_plan'](self.host,'monitor');self.host.fail_delete=True
        with self.assertRaisesRegex(RuntimeError,'injected'):x['uninstall'](self.host,'monitor',plan['expected'])
        self.assertEqual(self.host.snapshot('monitor'),before)
        self.assertEqual(json.loads(next((self.base/'uninstalls').glob('*.json')).read_text())['phase'],'recovered')
    def test_interrupted_recovery_can_retry_after_partial_task_creation(self):
        plan=x['uninstall_plan'](self.host,'monitor');result=x['uninstall'](self.host,'monitor',plan['expected']);journal=Path(result['transaction']);self.host.fail_create_after=2
        with self.assertRaises(RuntimeError):x['recover'](self.host,journal)
        self.assertEqual(len(self.host.tasks),2)
        self.host.fail_create_after=None;x['recover'](self.host,journal);self.assertEqual(len(self.host.tasks),4)
    def test_recovery_rechecks_existing_tasks_after_stopping_services(self):
        before = self.host.snapshot('monitor')
        plan = x['uninstall_plan'](self.host, 'monitor')
        result = x['uninstall'](self.host, 'monitor', plan['expected'])
        journal = Path(result['transaction'])
        self.host.tasks['0'] = copy.deepcopy(before['tasks']['0'])
        plan = x['recovery_plan'](self.host, journal)
        changed = before['tasks']['0']['command']+' changed-during-stop'
        self.host.stop = lambda: self.host.tasks['0'].update(command=changed)
        with self.assertRaisesRegex(ValueError, 'owned task changed since uninstall'):
            x['recover'](self.host, journal, plan['expected'])
        self.assertEqual(list(self.host.tasks), ['0'])
        self.assertEqual(self.host.tasks['0']['command'], changed)
        self.assertEqual(self.host.apps, {})
        self.assertFalse((self.base/'task-rebindings.json').exists())

    def test_uninstall_does_not_delete_tasks_changed_during_stop(self):
        plan=x['uninstall_plan'](self.host,'monitor')
        self.host.stop=lambda: self.host.tasks['0'].update(timeout=91)
        with self.assertRaisesRegex(ValueError,'tasks changed while stopping'):
            x['uninstall'](self.host,'monitor',plan['expected'])
        self.assertEqual(len(self.host.tasks),4)
        self.assertEqual(self.host.tasks['0']['timeout'],91)
        self.assertIn('monitor',self.host.apps)

    def test_recovery_refuses_journal_from_another_native_root(self):
        plan=x['uninstall_plan'](self.host,'monitor')
        journal=Path(x['uninstall'](self.host,'monitor',plan['expected'])['transaction'])
        record=json.loads(journal.read_bytes())
        record['before']['tasks']['0']['command']=record['before']['tasks']['0']['command'].replace(
            'native-release.fixture','nested/native-release.fixture')
        m['atomic'](journal,record)
        old_stop=self.host.stop_count
        with self.assertRaisesRegex(ValueError,'another root'):
            x['recover'](self.host,journal)
        self.assertEqual(self.host.tasks,{})
        self.assertEqual(self.host.apps,{})
        self.assertEqual(self.host.stop_count,old_stop)

    def test_prepared_uninstall_must_be_recovered_before_another(self):
        m['atomic'](self.base/'uninstalls/test.json',{'phase':'prepared'})
        with self.assertRaisesRegex(ValueError,'pending'):x['uninstall_plan'](self.host,'monitor')

    def test_uninstall_refuses_named_volumes_that_middleware_would_delete(self):
        self.host.apps['monitor']['services']['monitor']['volumes']=[{'type':'volume','source':'data','target':'/data'}]
        with self.assertRaisesRegex(ValueError,'volumes'):x['uninstall_plan'](self.host,'monitor')
        self.assertEqual(self.host.stop_count,0)

    def test_peer_native_consumer_and_changed_settings_refused(self):
        self.host.apps['peer']={'services':{'monitor':{'volumes':[str(self.base/'api')+':/control']}}}
        with self.assertRaises(ValueError):x['uninstall_plan'](self.host,'monitor')
        del self.host.apps['peer'];plan=x['uninstall_plan'](self.host,'monitor');result=x['uninstall'](self.host,'monitor',plan['expected'])
        (self.base/'config/tls.key').write_text('changed')
        with self.assertRaises(ValueError):x['recover'](self.host,Path(result['transaction']))

if __name__=='__main__':unittest.main()
