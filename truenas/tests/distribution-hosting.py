"""Private hosting preparation contracts; real NGINX is exercised by deployment smoke checks."""
import json
import runpy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

x=runpy.run_path(str(Path(__file__).resolve().parents[1]/'distribution/prepare.py'))

class HostingTests(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory();self.addCleanup(tmp.cleanup);self.root=Path(tmp.name)
        self.bundle=self.root/'bundle';self.bundle.mkdir();(self.bundle/'LICENSE').write_text('fixture')
        self.token=self.root/'token';self.token.write_text('AbCdefghij0123456789_-abcdefghij0123456789');self.token.chmod(0o600)
        self.cert=self.root/'tls.crt';self.cert.write_text('fixture');self.key=self.root/'tls.key';self.key.write_text('fixture')
    def prepare(self,address='127.0.0.1',port=38444):
        return x['prepare'](self.bundle,self.root/'output',self.root/'trust','fixture',self.token,self.cert,self.key,address,port)
    def test_protected_files_digest_pin_and_no_secret_in_compose(self):
        with patch.dict(x['d'],{'verify':lambda *a:({'sequence':5},'a'*64)}),patch.object(x['subprocess'],'run'):
            result=self.prepare()
        root=self.root/'output';compose=json.loads((root/'compose.json').read_text());service=compose['services']['distribution']
        self.assertFalse(result['deployed']);self.assertIn('@sha256:',service['image']);self.assertTrue(service['read_only'])
        self.assertEqual(service['ports'][0]['host_ip'],'127.0.0.1');self.assertTrue(all(v['read_only'] for v in service['volumes']))
        self.assertNotIn(self.token.read_text(),(root/'compose.json').read_text());self.assertNotIn(self.token.read_text(),(root/'nginx.conf').read_text())
        self.assertEqual((root/'private').stat().st_mode&0o777,0o700)
        self.assertEqual((root/'private/tls.key').stat().st_mode&0o777,0o400)
        self.assertIn('"~^Bearer ',(root/'private/bearer.conf').read_text())
    def test_public_wildcard_port_and_regex_tokens_refused(self):
        for address,port in [('0.0.0.0',38444),('8.8.8.8',38444),('127.0.0.1',443)]:
            with self.assertRaises(ValueError):self.prepare(address,port)
        self.token.write_text('a'*32+'.*')
        with self.assertRaises(ValueError):self.prepare()
    def test_failed_copy_verification_removes_incomplete_output(self):
        calls=[]
        def verify(*args):
            calls.append(args)
            if len(calls)>1:raise ValueError('changed copy')
            return {'sequence':5},'a'*64
        with patch.dict(x['d'],{'verify':verify}),patch.object(x['subprocess'],'run'):
            with self.assertRaises(ValueError):self.prepare()
        self.assertFalse((self.root/'output').exists())

if __name__=='__main__':unittest.main()
