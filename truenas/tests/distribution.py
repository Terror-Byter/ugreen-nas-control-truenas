"""Real OpenSSH signing/verification, replay protection and bounded HTTPS distribution."""
import copy
import functools
import http.server
import ssl
import threading
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
import time
import unittest

x=runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/distribution.py'))

class DistributionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory();cls.root=Path(cls.tmp.name);cls.key=cls.root/'key'
        subprocess.run(['ssh-keygen','-q','-t','ed25519','-N','','-f',str(cls.key)],check=True)
        cls.trust=cls.root/'allowed_signers';cls.trust.write_text('fixture namespaces="'+x['NAMESPACE']+'" '+cls.key.with_suffix('.pub').read_text());cls.trust.chmod(0o600)
    @classmethod
    def tearDownClass(cls):cls.tmp.cleanup()
    def setUp(self):
        self.tmpcase=tempfile.TemporaryDirectory(dir=self.root);self.addCleanup(self.tmpcase.cleanup);self.base=Path(self.tmpcase.name);self.bundle=self.base/'bundle';self.bundle.mkdir()
        for name in x['ASSETS']:(self.bundle/name).write_bytes(('fixture '+name).encode())
        now=int(time.time());self.meta={'schema':1,'namespace':x['NAMESPACE'],'channel':'testing','sequence':1,'version':'fixture-1','issued':now,'expires':now+3600,'model':'DXP4800 GT','truenas':'25.10','image':'ugreen-nas-control-truenas:fixture','image_id':'sha256:'+'a'*64,'source':{'commit':'b'*40,'dirty':True,'archive_sha256':x['file_digest'](self.bundle/'source.tar.gz')},'assets':{name:{'bytes':(self.bundle/name).stat().st_size,'sha256':x['file_digest'](self.bundle/name)} for name in x['ASSETS']}}
        self.sign()
    def sign(self,namespace=None):
        raw=x['canonical'](self.meta);(self.bundle/'manifest.json').write_bytes(raw)
        result=subprocess.run(['ssh-keygen','-Y','sign','-f',str(self.key),'-n',namespace or x['NAMESPACE']],input=raw,capture_output=True,check=True)
        (self.bundle/'manifest.json.sig').write_bytes(result.stdout)
    def verify(self,**kw):return x['verify'](self.bundle,self.trust,'fixture',**kw)
    def stage(self,name,**kw):return x['stage'](self.bundle,self.base/name,self.trust,'fixture',self.base/'accepted.json',**kw)
    def test_valid_signature_and_private_staging(self):
        self.assertEqual(self.verify()[0]['sequence'],1)
        self.stage('stage');self.assertEqual((self.base/'stage/manager.py').stat().st_mode&0o777,0o400)
        self.stage('same-content-retry')
    def test_modified_assets_and_unexpected_entries_rejected(self):
        (self.bundle/'manager.py').write_text('changed')
        with self.assertRaises(ValueError):self.verify()
        (self.bundle/'extra').write_text('injected')
        with self.assertRaises(ValueError):self.verify()
    def test_manifest_signature_namespace_identity_and_revocation(self):
        self.meta['sequence']=2;(self.bundle/'manifest.json').write_bytes(x['canonical'](self.meta))
        with self.assertRaises(subprocess.CalledProcessError):self.verify()
        self.sign('wrong-namespace')
        with self.assertRaises(subprocess.CalledProcessError):self.verify()
        self.sign()
        with self.assertRaises(subprocess.CalledProcessError):x['verify'](self.bundle,self.trust,'other')
        revoked=self.base/'revoked';revoked.write_text(self.key.with_suffix('.pub').read_text())
        with self.assertRaises(subprocess.CalledProcessError):self.verify(revocations=revoked)
    def test_expiry_future_dates_channel_and_minimum_sequence(self):
        for key,value in [('expires',int(time.time())-1),('issued',int(time.time())+1000)]:
            old=self.meta[key];self.meta[key]=value;self.sign()
            with self.assertRaises(ValueError):self.verify()
            self.meta[key]=old
        self.sign()
        with self.assertRaises(ValueError):self.verify(channel='stable')
        with self.assertRaises(ValueError):self.verify(minimum=2)
        self.meta['channel']='stable';self.sign()
        with self.assertRaises(ValueError):self.verify(channel='stable')
    def test_replay_and_same_sequence_different_content_rejected(self):
        self.meta['sequence']=2;self.sign();self.stage('new')
        self.meta['sequence']=1;self.sign()
        with self.assertRaises(ValueError):self.stage('old')
        self.meta['sequence']=2;self.meta['version']='different';self.sign()
        with self.assertRaises(ValueError):self.stage('equivocation')
    def test_bundle_cannot_provide_its_own_trust_or_symlink_asset(self):
        trust=self.bundle/'trust';trust.write_text(self.trust.read_text())
        with self.assertRaises(ValueError):x['verify_signature'](self.bundle,trust,'fixture')
        trust.unlink();(self.bundle/'manager.py').unlink();(self.bundle/'manager.py').symlink_to(self.key)
        with self.assertRaises(ValueError):self.verify()
    def test_duplicate_keys_and_unexpected_asset_paths_rejected(self):
        raw=(self.bundle/'manifest.json').read_bytes().replace(b'"schema":1',b'"schema":1,"schema":1')
        with self.assertRaises(ValueError):x['descriptor'](raw)
        self.meta['assets']['../outside']=self.meta['assets'].pop('manager.py')
        with self.assertRaises(ValueError):x['descriptor'](x['canonical'](self.meta))
    def test_staging_input_limits_fifo_and_symlink_substitution(self):
        source=self.base/'growing';source.write_bytes(b'1234')
        with self.assertRaises(ValueError):x['bounded_copy'](source,self.base/'output',3)
        self.assertFalse((self.base/'output').exists())
        fifo=self.base/'fifo';os.mkfifo(fifo)
        with self.assertRaises(ValueError):x['bounded_copy'](fifo,self.base/'output',4)
        link=self.base/'link';link.symlink_to(source)
        with self.assertRaises(OSError):x['bounded_copy'](link,self.base/'output',4)

    def test_https_fetch_and_signature_before_payload_download(self):
        cert=self.base/'tls.crt';key=self.base/'tls.key'
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:TRUE','-keyout',str(key),'-out',str(cert)],check=True,capture_output=True)
        requests=[]
        class Handler(http.server.SimpleHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):requests.append(self.path);super().do_GET()
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(self.bundle)))
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key);server.socket=context.wrap_socket(server.socket,server_side=True)
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        try:
            url='https://127.0.0.1:'+str(server.server_port)+'/'
            result=x['fetch'](url,self.base/'fetched',self.trust,'fixture',self.base/'state.json',ca=cert)
            self.assertFalse(result['installed']);self.assertEqual(result['sequence'],1)
            requests.clear();self.meta['sequence']=2;(self.bundle/'manifest.json').write_bytes(x['canonical'](self.meta))
            with self.assertRaises(subprocess.CalledProcessError):x['fetch'](url,self.base/'rejected',self.trust,'fixture',self.base/'state.json',ca=cert)
            self.assertEqual(requests,['/manifest.json','/manifest.json.sig'])
        finally:server.shutdown();server.server_close();thread.join()

    def test_authenticated_https_fetch_and_redirect_boundaries(self):
        cert=self.base/'auth.crt';key=self.base/'auth.key';token=self.base/'token';token.write_text('fixture-secret');token.chmod(0o600)
        subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-addext','basicConstraints=critical,CA:TRUE','-keyout',str(key),'-out',str(cert)],check=True,capture_output=True)
        requests=[];cross=[]
        class Sink(http.server.BaseHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):cross.append(self.headers.get('Authorization'));self.send_response(200);self.end_headers()
        sink=http.server.ThreadingHTTPServer(('127.0.0.1',0),Sink)
        mode={'redirect':False,'cross':False}
        class Handler(http.server.SimpleHTTPRequestHandler):
            def log_message(self,*args):pass
            def do_GET(self):
                requests.append(self.path)
                if self.headers.get('Authorization')!='Bearer fixture-secret':
                    self.send_response(401,'fixture-secret');self.end_headers();return
                if mode['cross']:
                    self.send_response(302);self.send_header('Location','https://127.0.0.1:'+str(sink.server_port)+'/');self.end_headers();return
                if mode['redirect'] and not self.path.startswith('/files/'):
                    self.send_response(302);self.send_header('Location','/files'+self.path);self.end_headers();return
                if self.path.startswith('/files/'):self.path=self.path[len('/files'):]
                super().do_GET()
        server=http.server.ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(self.bundle)))
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER);context.load_cert_chain(cert,key)
        threads=[]
        for item in (server,sink):
            item.socket=context.wrap_socket(item.socket,server_side=True);thread=threading.Thread(target=item.serve_forever,daemon=True);thread.start();threads.append(thread)
        try:
            url='https://127.0.0.1:'+str(server.server_port)+'/'
            def fetch(name,**kw):return x['fetch'](url,self.base/name,self.trust,'fixture',self.base/'auth-state.json',ca=cert,**kw)
            with self.assertRaisesRegex(ValueError,'status 401') as error:fetch('missing')
            self.assertNotIn('fixture-secret',str(error.exception));self.assertFalse((self.base/'auth-state.json').exists())
            token.write_text('wrong')
            with self.assertRaisesRegex(ValueError,'status 401'):fetch('wrong',token_file=token)
            token.write_text('fixture-secret');mode['redirect']=True
            self.assertEqual(fetch('authenticated',token_file=token)['sequence'],1)
            mode['cross']=True
            with self.assertRaisesRegex(ValueError,'another origin'):fetch('cross',token_file=token)
            self.assertEqual(cross,[])
            self.assertFalse((self.base/'cross').exists())
        finally:
            for item in (server,sink):item.shutdown();item.server_close()
            for thread in threads:thread.join()

    def test_private_token_files_and_header_injection(self):
        path=self.base/'token';path.write_text('valid-token\n');path.chmod(0o600)
        self.assertEqual(x['bearer_token'](path),'valid-token')
        path.chmod(0o644)
        with self.assertRaises(ValueError):x['bearer_token'](path)
        path.chmod(0o600)
        for value in ('', 'token\r\nInjected: yes','a'*4097):
            path.write_text(value)
            with self.assertRaises(ValueError):x['bearer_token'](path)
        path.unlink();path.symlink_to(self.key)
        with self.assertRaises(ValueError):x['bearer_token'](path)
        auth=x['BearerAuth']('https://example.test/','secret')
        for url in ('http://example.test/','https://user:password@example.test/','https://example.test:444/'):
            with self.assertRaises(ValueError):auth.https_request(__import__('urllib.request',fromlist=['Request']).Request(url))

    def test_signed_cleanup_quarantine_purge_references_and_stale_plan(self):
        from unittest.mock import patch
        life=runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/lifecycle.py'))
        class Host:
            def api(self,method,*args):return []
        host=Host();root=self.base/'owned';root.mkdir();directory=root/'distributions';directory.mkdir()
        state=self.base/'accepted.json'
        x['stage'](self.bundle,directory/'old',self.trust,'fixture',state)
        self.meta['sequence']=2;self.sign();x['stage'](self.bundle,directory/'new',self.trust,'fixture',state)
        args=(host,self.trust,'fixture',state,1,'testing')
        with patch.dict(life['distributions_plan'].__globals__,{'BASE':root}),patch.dict(life['m'],{'protected':lambda p:None}):
            plan=life['distributions_plan'](*args)
            self.assertEqual([Path(r['path']).name for r in plan['remove']],['old'])
            self.assertNotIn('references',plan);self.assertIn('references_sha256',plan)
            native=root/('release-'+self.meta['assets']['native.tar.gz']['sha256'][:24]);native.mkdir()
            with self.assertRaises(ValueError):life['distributions_apply'](*args,plan['expected'])
            self.assertFalse(life['distributions_plan'](*args)['remove']);native.rmdir()
            life['distributions_apply'](*args,plan['expected'])
            self.assertTrue((root/'retired-distributions/old').exists())
            plan=life['distributions_plan'](*args);life['distributions_apply'](*args,plan['expected'],purge=True)
            self.assertFalse((root/'retired-distributions/old').exists());self.assertTrue((directory/'new').exists())
            self.assertEqual(len(list((root/'distribution-cleanups').glob('*.json'))),2)
            (directory/'new/unexpected').write_text('keep')
            with self.assertRaises(ValueError):life['distributions_plan'](*args)

    def test_expired_bundle_authenticated_only_for_cleanup(self):
        self.meta['issued']=int(time.time())-7200;self.meta['expires']=int(time.time())-3600;self.sign()
        with self.assertRaises(ValueError):self.verify()
        self.assertEqual(self.verify(allow_expired=True)[0]['sequence'],1)
        (self.bundle/'manager.py').write_text('tampered')
        with self.assertRaises(ValueError):self.verify(allow_expired=True)

    def test_http_downgrade_and_existing_stage_rejected(self):
        with self.assertRaises(ValueError):x['download'](None,'http://localhost/asset',self.base/'file',1)
        with self.assertRaises(ValueError):x['HTTPSRedirect']().redirect_request(None,None,302,'',{},'http://localhost/file')
        self.stage('existing')
        with self.assertRaises(ValueError):self.stage('existing')

if __name__=='__main__':unittest.main()
