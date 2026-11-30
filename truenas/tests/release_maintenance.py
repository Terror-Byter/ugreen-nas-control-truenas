"""Settings migration durability, cleanup references and fresh Compose contract."""
import base64
import copy
import contextlib
import io
import json
import os
from pathlib import Path
import runpy
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

root=Path(__file__).resolve().parents[1]/'release'
x=runpy.run_path(str(root/'maintenance.py'));prepare=runpy.run_path(str(root/'prepare.py'))

class Host:
    def __init__(self):self.tasks=[];self.config={};self.state='inactive'
    def api(self,method,*args):
        if method=='initshutdownscript.query':return self.tasks
        if method=='app.query':return [{'id':'monitor'}]
        if method=='app.config':return self.config
        raise AssertionError(method)
    def run(self,*args):return ''
    def unit(self,*args):return self.state

class MaintenanceTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.base=Path(self.tmp.name)
        globals=x['cleanup_plan'].__globals__;self.patch=patch.dict(globals,{'BASE':self.base});self.patch.start();self.addCleanup(self.patch.stop)
        self.protected=patch.dict(x['m'],{'protected':lambda p:None});self.protected.start();self.addCleanup(self.protected.stop)
        self.host=Host()
    def settings(self,path,value=b'fan_control="0"\nmqtt_pass="secret"\n# retained\nunknown="keep"\n'):
        path.mkdir();(path/'fan.cfg').write_bytes(value);return path
    def archive(self,source):
        data=x['canonical'](x['settings_document'](source));path=self.base/'transfer.json';path.write_bytes(data);return path,x['sha'](data)
    def release(self,n):
        root=self.base/('release-'+str(n)*24);root.mkdir();(root/'native').mkdir();(root/'native/file').write_text(str(n))
        (root/'release.json').write_text(json.dumps({'files':{'native/file':x['sha'](str(n).encode())}}))
        (root/'native/manifest.json').write_text('{}');(root/'admin').mkdir();(root/'admin/manifest.json').write_text('{}');return root
    def test_settings_preserve_unknown_credentials_and_script_modes(self):
        src=self.settings(self.base/'source');(src/'sensors.d').mkdir();script=src/'sensors.d/custom';script.write_bytes(b'#!/bin/sh\nprintf 42');script.chmod(0o700)
        archive,digest=self.archive(src);dest=self.base/'settings-import-test'
        plan,_=x['import_plan'](archive,digest,dest);x['import_settings'](archive,digest,dest,plan['expected'])
        self.assertEqual(x['settings_document'](src),x['settings_document'](dest));self.assertEqual((dest/'fan.cfg').stat().st_mode&0o777,0o600)
        with self.assertRaises(ValueError):x['import_plan'](archive,digest,dest)
    def test_legacy_envelope_and_unknown_future_versions(self):
        doc={'schema':0,'kind':'ugreen-native-settings','files':{'fan.cfg':base64.b64encode(b'cfg_version="2"\ncustom="kept"').decode()}}
        self.assertIn(b'custom',x['decode'](doc)['fan.cfg'][0])
        doc['files']['fan.cfg']=base64.b64encode(b'cfg_version="3"').decode()
        with self.assertRaises(ValueError):x['decode'](doc)
        doc['schema']=9
        with self.assertRaises(ValueError):x['decode'](doc)
    def test_reject_unsafe_paths_symlinks_collisions_and_stale_import(self):
        src=self.settings(self.base/'source');archive,digest=self.archive(src);doc=json.loads(archive.read_text());entry=doc['files']['fan.cfg']
        for name in ('../escape','/absolute','a/../../b','.settings.lock'):
            bad=copy.deepcopy(doc);bad['files'][name]=entry
            with self.assertRaises(ValueError):x['decode'](bad)
        bad=copy.deepcopy(doc);bad['files']['fan.cfg/child']=entry
        with self.assertRaises(ValueError):x['decode'](bad)
        (src/'link').symlink_to(src/'fan.cfg')
        with self.assertRaises(ValueError):x['settings_document'](src)
        with self.assertRaises(ValueError):x['import_settings'](archive,digest,self.base/'new','stale')
    def test_activation_recovery_and_post_migration_edits(self):
        old=self.settings(self.base/'settings');new=self.settings(self.base/'settings-import-new',b'fan_control="0"\nmode="quiet"\n')
        before=x['settings_document'](old);plan=x['settings_activation'](self.host,new)
        result=x['settings_activation'](self.host,new,plan['expected']);journal=Path(result['journal'])
        saved=(old/'fan.cfg').read_bytes();(old/'fan.cfg').write_bytes(saved+b'# edited')
        recovery=x['recover_settings'](self.host,journal)
        with self.assertRaises(ValueError):x['recover_settings'](self.host,journal,recovery['expected'])
        (old/'fan.cfg').write_bytes(saved);recovery=x['recover_settings'](self.host,journal);x['recover_settings'](self.host,journal,recovery['expected'])
        self.assertEqual(x['settings_document'](old),before)
    def test_interrupted_activation_before_second_rename_is_recoverable(self):
        old=self.settings(self.base/'settings');new=self.settings(self.base/'settings-import-new',b'mode="quiet"\n');backup=self.base/'settings-backup-test'
        state={'schema':1,'phase':'prepared','source':str(new),'backup':str(backup),'before':x['sha'](x['canonical'](x['settings_document'](old))),'incoming':x['sha'](x['canonical'](x['settings_document'](new)))}
        journal=self.base/'settings-transfers'/'test.json';x['m']['atomic'](journal,state);old.rename(backup)
        recovery=x['recover_settings'](self.host,journal);x['recover_settings'](self.host,journal,recovery['expected']);self.assertTrue((old/'fan.cfg').exists())
    def test_activation_refuses_active_services(self):
        self.settings(self.base/'settings');new=self.settings(self.base/'settings-import-new');self.host.state='active'
        with self.assertRaises(ValueError):x['settings_activation'](self.host,new)
    def test_cleanup_protects_running_and_recoverable_releases_then_quarantines_and_purges(self):
        a,b,c,d=[self.release(n) for n in range(1,5)];self.host.tasks=[{'command':'exec '+str(a/'native/file')}]
        journal=self.base/'deployments'/('a'*32+'.json');x['m']['atomic'](journal,{'schema':2,'phase':'applied','release':str(b),'before':{}})
        plan=x['cleanup_plan'](self.host,1);self.assertEqual([r['path'] for r in plan['remove']],[str(c)])
        x['cleanup'](self.host,1,plan['expected']);self.assertFalse(c.exists());quarantine=self.base/'retired-releases'/c.name;self.assertTrue(quarantine.exists())
        plan=x['cleanup_plan'](self.host,1)
        self.host.tasks.append({'command':str(c/'native/file')})
        with self.assertRaises(ValueError):x['cleanup'](self.host,1,plan['expected'],purge=True)
        self.assertNotIn(str(quarantine),[r['path'] for r in x['cleanup_plan'](self.host,1)['remove']])
        self.host.tasks.pop();plan=x['cleanup_plan'](self.host,1);x['cleanup'](self.host,1,plan['expected'],purge=True);self.assertFalse(quarantine.exists());self.assertTrue(a.exists() and b.exists() and d.exists())
        retire=x['retirement'](journal);x['retirement'](journal,retire['expected']);self.assertEqual(json.loads(journal.read_text())['phase'],'retired')
        self.assertIn(str(b),[r['path'] for r in x['cleanup_plan'](self.host,1)['remove']])
    def test_uninstall_recovery_record_protects_native_release(self):
        a,b=[self.release(n) for n in (1,2)]
        x['m']['atomic'](self.base/'uninstalls/test.json',{'phase':'uninstalled','before':{'command':str(a/'native/file')}})
        self.assertEqual(x['cleanup_plan'](self.host,1)['remove'],[])

    def test_cleanup_stale_reference_and_modified_payload_refused(self):
        a,b=[self.release(n) for n in (1,2)];plan=x['cleanup_plan'](self.host,1);self.host.tasks=[str(a)]
        with self.assertRaises(ValueError):x['cleanup'](self.host,1,plan['expected'])
        (a/'native/file').write_text('changed')
        with self.assertRaises(ValueError):x['cleanup_plan'](self.host,1)
    def test_cleanup_plan_ignores_volatile_systemd_process_metadata(self):
        release=self.release(1);self.host.run=lambda *args:'ExecStart={ path='+str(release/'native/file')+' ; pid=100 ; start_time=old }'
        before=x['cleanup_plan'](self.host,1)
        self.host.run=lambda *args:'ExecStart={ path='+str(release/'native/file')+' ; pid=200 ; start_time=new }'
        self.assertEqual(x['cleanup_plan'](self.host,1)['expected'],before['expected'])

    def test_newer_quarantine_cannot_displace_last_active_release(self):
        active, retired = [self.release(n) for n in (1,2)]
        trash = self.base/'retired-releases'; trash.mkdir()
        retired = retired.rename(trash/retired.name)
        os.utime(active, ns=(1_000_000_000, 1_000_000_000))
        os.utime(retired, ns=(2_000_000_000, 2_000_000_000))
        plan = x['cleanup_plan'](self.host, 1)
        self.assertEqual([r['path'] for r in plan['protected']], [str(active)])
        self.assertEqual([r['path'] for r in plan['remove']], [str(retired)])

    def test_pending_transactions_cannot_be_retired(self):
        journal=self.base/'deployments'/('b'*32+'.json')
        x['m']['atomic'](journal,{'schema':2,'phase':'rollback-failed'})
        with self.assertRaises(ValueError):x['retirement'](journal)

    def test_fresh_compose_preserves_isolation_and_native_bind(self):
        doc=prepare['compose'](Path('/mnt/services/new'),'release:tag','192.0.2.4',38443);service=doc['services']['monitor']
        self.assertIn('DXP4800 GT with TrueNAS SCALE 25.10.8',doc['x-notes'])
        self.assertIn('Terror-Byter, Mike (Sproxsie)',doc['x-notes'])
        self.assertNotIn('192.0.2.4',doc['x-notes'])
        self.assertNotIn('x-icon',doc)
        alt=prepare['compose'](Path('/mnt/Other-Pool/app'),'release:tag','nas.local',38443,
                               Path('/mnt/Other-Pool/Apps/Native'))
        bind=next(v for v in alt['services']['monitor']['volumes'] if v['target']=='/control')
        self.assertEqual(bind['source'],'/mnt/Other-Pool/Apps/Native/api')
        self.assertTrue(bind['read_only'])

        self.assertEqual(service['user'],'33:33');self.assertTrue(service['read_only']);self.assertEqual(service['cap_drop'],['ALL'])
        self.assertTrue(next(v for v in service['volumes'] if v['target']=='/control')['read_only'])

    def test_https_preparation_returns_a_valid_ipv6_url(self):
        address = '2001:db8::4'
        def fake_certificate(args, **kwargs):
            self.assertIn('subjectAltName=IP:' + address, args)
            Path(args[args.index('-out') + 1]).write_text('mock PEM')
            Path(args[args.index('-keyout') + 1]).write_text('mock key')
        def fake_docker(args, **kwargs):
            if args[1:3] == ['image', 'inspect']:
                return b'[{"Id":"fake","Architecture":"amd64","Os":"linux"}]'
            self.assertEqual(args[1], 'run')
            return b'fixture-auth'
        with tempfile.TemporaryDirectory() as directory, patch('os.chown'), patch.dict(prepare['m'], protected=lambda _: None), \
                patch('subprocess.run', side_effect=fake_certificate), \
                patch('subprocess.check_output', side_effect=fake_docker), \
                patch('ssl.PEM_cert_to_DER_cert', return_value=b'fixture'):
            previous_umask=os.umask(0o077)
            try:
                result = prepare['prepare'](Path(directory)/'data', 'release:tag', 'fake', address, 38443, 'admin', 'fixture-only')
            finally:
                os.umask(previous_umask)
            data=Path(result['compose']).parent
            self.assertEqual(data.stat().st_mode & 0o777, 0o700)
            for child in ('config','logs'):
                self.assertEqual((data/child).stat().st_mode & 0o777, 0o750)
            for child in ('tls.crt','tls.key','managed-login'):
                self.assertEqual((data/'config'/child).stat().st_mode & 0o777, 0o640)
            self.assertEqual(result['url'], 'https://[2001:db8::4]:38443/', 'IPv6 URL must bracket the address')
            self.assertEqual((data/'login').stat().st_mode & 0o777, 0o700)
            self.assertEqual((data/'login/users.htpasswd').stat().st_mode & 0o777, 0o600)
            self.assertFalse((data/'config/users.htpasswd').exists())
            self.assertEqual(result['username'], 'admin')
            self.assertEqual(urlsplit(result['url']).hostname, address)
            self.assertEqual(urlsplit(result['url']).port, 38443)
            self.assertEqual(json.loads(Path(result['compose']).read_text())['x-portals'][0]['host'], address)

    def test_interactive_prepare_uses_Admin_and_requires_matching_passwords(self):
        main=prepare['main']
        args=['prepare.py','--data','/test/data','--image','release:tag',
              '--image-id','fake','--host','nas.example']
        with patch.object(sys,'argv',args), patch('os.geteuid',return_value=0), \
             patch.dict(main.__globals__), contextlib.redirect_stdout(io.StringIO()), \
             contextlib.redirect_stderr(io.StringIO()):
            from unittest.mock import Mock
            install=Mock(return_value={})
            main.__globals__['prepare']=install
            with patch('getpass.getpass',side_effect=['first choice','different choice']) as prompt:
                with self.assertRaises(SystemExit) as error: main()
                self.assertEqual(error.exception.code,2)
                self.assertEqual(prompt.call_count,2)
                install.assert_not_called()
            with patch('getpass.getpass',side_effect=['user chosen secret','user chosen secret']) as prompt:
                main()
                self.assertEqual([c.args[0] for c in prompt.call_args_list],
                                 ['New password for Admin: ','Confirm password for Admin: '])
                self.assertEqual(install.call_args.args[5:7], ('Admin','user chosen secret'))


if __name__=='__main__':unittest.main()
