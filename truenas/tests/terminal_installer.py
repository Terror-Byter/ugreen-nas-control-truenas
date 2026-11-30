import json
import runpy
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

t=runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/terminal.py'))
HASH='a'*64
IMAGE='fixture:beta'
ID='sha256:'+'9'*64


class Terminal(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name)
        self.pool=self.root/'Test-Pool';self.pool.mkdir()
        self.model=self.root/'model';self.model.write_text('DXP4800 GT')
        self.action=SimpleNamespace(action='install',pool=self.pool.name,port=38443,resume=False,host='nas.test')
        self.calls=[]
        self.owned_app=False
        self.responses=[]

    def invoke(self,answers):
        with patch('platform.machine',return_value='x86_64'):
            return t['workflow'](self.action,self.root,{'native-release.tar.gz':HASH},
                run=self.fake,prompt=lambda _:next(answers),display=self.responses.append,
                mount=self.root,protect=lambda p:p.lstat(),model_file=self.model)

    def fake(self,args,capture=False):
        args=list(map(str,args));self.calls.append(args)
        if args[:2]==['zpool','list']:return 'Test-Pool ONLINE'
        if args[:3]==['midclt','call','system.version']:return 'TrueNAS-25.10.8'
        if args[:3]==['midclt','call','app.query']:return '[{}]' if self.owned_app else '[]'
        if args[:3]==['midclt','call','initshutdownscript.query']:return '[]'
        if args[1:3]==['image','ls']:return ''
        if args[1:3]==['image','inspect']:return ID+' linux/amd64'
        if args[0]=='docker' and args[1]=='load':return None
        if args[3].endswith('prepare.py'):
            self.assertNotIn('--password-stdin',args)
            return json.dumps(dict(username='Admin',url='https://nas.test:38443/',certificate_sha256=HASH))
        if args[4]=='inspect':return json.dumps(dict(image=IMAGE,image_id=ID,version='fixture'))
        if args[4]=='plan':
            self.assertIn('--compose',args);return json.dumps(dict(action='install',led_startup='stock status',expected=HASH))
        if args[4]=='rollback-plan':return json.dumps(dict(expected=HASH,settings='preserved'))
        if args[4] in ('apply','rollback'):
            self.assertEqual(args[args.index('--expected')+1],HASH);return None
        raise AssertionError(args)

    def test_install_order(self):
        self.assertTrue(self.invoke(iter(('PREPARE','INSTALL'))))
        self.assertEqual([a[4] for a in self.calls if len(a)>4 and a[3].endswith('manager.py')],['inspect','plan','apply'])
        self.assertIn('Username: Admin', '\n'.join(self.responses))

    def test_cancel_before_changes_and_before_activation(self):
        self.assertFalse(self.invoke(iter(('',))))
        self.assertFalse((self.pool/'UGREEN-NAS-Control').exists())
        self.assertFalse(any('load' in a for a in self.calls))
        self.calls.clear()
        self.assertFalse(self.invoke(iter(('PREPARE',''))))
        self.assertFalse(any('apply' in a for a in self.calls))

    def test_legacy_app_refused_before_load(self):
        self.owned_app=True
        with self.assertRaisesRegex(ValueError,'existing NAS Control app'):
            self.invoke(iter(()))
        self.assertFalse(any(a[0]=='docker' for a in self.calls))

    def test_rollback_confirmation_and_token(self):
        self.action=SimpleNamespace(action='rollback',native_root=str(self.pool/'test'),transaction=Path('/example/record.json'))
        self.assertFalse(self.invoke(iter(('',))))
        self.assertEqual(len(self.calls),1)
        self.calls.clear()
        self.assertTrue(self.invoke(iter(('ROLLBACK',))))
        self.assertEqual([a[4] for a in self.calls],['rollback-plan','rollback'])

    def test_manifest_rejects_tampering(self):
        for name in t['FILES']:
            path=self.root/name;path.parent.mkdir(exist_ok=True)
            path.write_text(name)
        manifest=self.root/'INSTALL-MANIFEST.json'
        manifest.write_text(json.dumps({name:t['digest'](self.root/name) for name in t['FILES']}))
        expected=t['digest'](manifest)
        self.assertEqual(set(t['verify'](self.root,expected,lambda p:p.lstat())),set(t['FILES']))
        (self.root/'installer/manager.py').write_text('tampered')
        with self.assertRaisesRegex(ValueError,'SHA-256 mismatch: installer/manager'):
            t['verify'](self.root,expected,lambda p:p.lstat())
        with self.assertRaisesRegex(ValueError,'manifest SHA-256 mismatch'):
            t['verify'](self.root,'b'*64,lambda p:p.lstat())


if __name__=='__main__':unittest.main()
