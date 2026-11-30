#!/usr/bin/env python3
"""Signed, self-contained TrueNAS distributions. Trust must be supplied independently."""
import argparse
import contextlib
import datetime
import fcntl
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import stat
import subprocess
import tarfile
import tempfile
import time
import urllib.parse
import urllib.request
import ssl

NAMESPACE='ugreen-truenas-release'
TOOLS=('manager.py','maintenance.py','prepare.py','lifecycle.py','distribution.py','pack.py')
ASSETS=set(TOOLS)|{'native.tar.gz','image.tar.gz','source.tar.gz','LICENSE','OPERATOR-GUIDE.md','RELEASE.md'}
MAX_MANIFEST=128*1024
MAX_ASSET=4*1024**3


def require(ok,message):
    if not ok:raise ValueError(message)


def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':')).encode()
def digest(data):return hashlib.sha256(data).hexdigest()
def unique(pairs):
    result={}
    for key,value in pairs:require(key not in result,'duplicate manifest key');result[key]=value
    return result


@contextlib.contextmanager
def input_file(path,limit):
    # No blocking on a substituted FIFO, and no final-component symlink following.
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,'rb') as stream:
        info=os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size<=limit,'bounded regular input required: '+str(path))
        yield stream


def blocks(stream,limit):
    total=0
    while block:=stream.read(min(1024*1024,limit-total+1)):
        total+=len(block);require(total<=limit,'input grew beyond its size limit');yield block


def file_digest(path):
    h=hashlib.sha256()
    with input_file(path,MAX_ASSET) as stream:
        for block in blocks(stream,MAX_ASSET):h.update(block)
    return h.hexdigest()


def bounded_copy(source,target,limit):
    with input_file(source,limit) as stream,target.open('xb') as out:
        for block in blocks(stream,limit):out.write(block)
        out.flush();os.fsync(out.fileno())


def regular(path,limit):
    require(path.is_file() and not path.is_symlink(),'regular file required: '+str(path))
    require(path.stat().st_size<=limit,'file exceeds limit: '+path.name)


def trusted(path,bundle):
    regular(path,1024*1024)
    require(not path.resolve().is_relative_to(bundle.resolve()),'trust/revocation files must be outside the downloaded bundle')
    for item in (path,path.parent):
        st=item.stat();require(st.st_uid in (0,os.geteuid()) and not st.st_mode&0o022,'trust file and parent must have a trusted owner and no group/other writes')


def descriptor(raw,now=None,allow_expired=False):
    require(len(raw)<=MAX_MANIFEST,'manifest too large');value=json.loads(raw,object_pairs_hook=unique)
    require(set(value)=={'schema','namespace','channel','sequence','version','issued','expires','model','truenas','image','image_id','source','assets'},'unknown manifest fields')
    require(type(value['schema']) is int and value['schema']==1 and value['namespace']==NAMESPACE,'unsupported manifest')
    require(value['channel'] in ('testing','stable'),'unknown release channel')
    require(type(value['sequence']) is int and 1<=value['sequence']<=2**53,'invalid release sequence')
    require(re.fullmatch('[A-Za-z0-9_.-]{1,80}',value['version']),'invalid release version')
    require(value['model']=='DXP4800 GT' and value['truenas']=='25.10','unvalidated release target')
    require(re.fullmatch('sha256:[0-9a-f]{64}',value['image_id']),'invalid image ID')
    require(re.fullmatch('[A-Za-z0-9][A-Za-z0-9_./:@-]{0,200}',value['image']),'invalid image tag')
    now=int(time.time()) if now is None else now
    require(type(value['issued']) is int and type(value['expires']) is int and value['issued']<=now+300 and (allow_expired or now<value['expires']) and value['issued']<value['expires']<=value['issued']+90*86400,'expired, future-dated or overlong release validity')
    require(set(value['source'])=={'commit','dirty','archive_sha256'} and re.fullmatch('[0-9a-f]{40,64}',value['source']['commit']) and type(value['source']['dirty']) is bool,'invalid source provenance')
    require(value['channel']!='stable' or not value['source']['dirty'],'stable distribution requires a clean committed source tree')
    require(set(value['assets'])==ASSETS,'incomplete or unexpected distribution assets')
    for name,info in value['assets'].items():
        require(set(info)=={'bytes','sha256'} and type(info['bytes']) is int and 0<info['bytes']<=MAX_ASSET and re.fullmatch('[0-9a-f]{64}',info['sha256']),'invalid asset declaration: '+name)
    require(value['source']['archive_sha256']==value['assets']['source.tar.gz']['sha256'],'source identity mismatch')
    return value


def verify_signature(bundle,trust,identity,revocations=None,allow_expired=False):
    require(re.fullmatch('[A-Za-z0-9_.@+-]{1,128}',identity),'invalid signer identity')
    trusted(trust,bundle)
    regular(bundle/'manifest.json',MAX_MANIFEST);regular(bundle/'manifest.json.sig',65536)
    with input_file(bundle/'manifest.json',MAX_MANIFEST) as stream:raw=b''.join(blocks(stream,MAX_MANIFEST))
    value=descriptor(raw,allow_expired=allow_expired)
    args=['ssh-keygen','-Y','verify','-f',str(trust),'-I',identity,'-n',NAMESPACE,'-s',str(bundle/'manifest.json.sig')]
    if revocations:trusted(revocations,bundle);args+=['-r',str(revocations)]
    subprocess.run(args,input=raw,check=True,capture_output=True,timeout=20)
    return value,digest(raw)


def verify(bundle,trust,identity,revocations=None,channel='testing',minimum=1,allow_expired=False):
    value,manifest_hash=verify_signature(bundle,trust,identity,revocations,allow_expired)
    require(value['channel']==channel and value['sequence']>=minimum,'wrong channel or release below minimum sequence')
    require({p.name for p in bundle.iterdir()}==ASSETS|{'manifest.json','manifest.json.sig'},'unexpected distribution entries')
    for name,info in value['assets'].items():
        path=bundle/name;regular(path,MAX_ASSET)
        require(path.stat().st_size==info['bytes'] and file_digest(path)==info['sha256'],'asset size/digest mismatch: '+name)
    return value,manifest_hash


def checkpoint(value,manifest_hash,state,identity):
    current=json.loads(state.read_text(),object_pairs_hook=unique) if state.exists() else {'schema':1,'channels':{}}
    require(current.get('schema')==1 and isinstance(current.get('channels'),dict),'unsupported acceptance state')
    key=identity+':'+value['channel'];previous=current['channels'].get(key)
    if previous:
        require(value['sequence']>=previous['sequence'],'release replay below accepted sequence')
        require(value['sequence']!=previous['sequence'] or previous['manifest_sha256']==manifest_hash,'same sequence has different signed content')
    current['channels'][key]={'sequence':value['sequence'],'manifest_sha256':manifest_hash}
    return current


def atomic(path,value):
    fd,name=tempfile.mkstemp(prefix='.state-',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as out:out.write(canonical(value));out.flush();os.fsync(out.fileno())
        os.replace(name,path);sync(path.parent)
    finally:
        if os.path.exists(name):os.unlink(name)


def sync(path):
    fd=os.open(path,os.O_RDONLY)
    try:os.fsync(fd)
    finally:os.close(fd)


def stage(bundle,destination,trust,identity,state,revocations=None,channel='testing',minimum=1):
    require(destination.is_absolute() and destination.parent.is_dir() and not destination.exists() and not destination.is_symlink(),'new absolute stage directory required')
    require(state.is_absolute() and state.parent.is_dir() and not state.resolve().is_relative_to(bundle.resolve()),'acceptance state must be external to distribution')
    for parent in (destination.parent,state.parent):
        st=parent.stat();require(st.st_uid in (0,os.geteuid()) and not st.st_mode&0o022,'protected staging/state parent required')
    if state.exists():trusted(state,bundle)
    fd=os.open(str(state)+'.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        value,manifest_hash=verify(bundle,trust,identity,revocations,channel,minimum)
        next_state=checkpoint(value,manifest_hash,state,identity)
        temp=Path(tempfile.mkdtemp(prefix='.distribution-',dir=destination.parent))
        try:
            for name in ASSETS|{'manifest.json','manifest.json.sig'}:
                limit=value['assets'][name]['bytes'] if name in ASSETS else (MAX_MANIFEST if name=='manifest.json' else 65536)
                bounded_copy(bundle/name,temp/name,limit);(temp/name).chmod(0o400)
            # Recheck the private copy: downloaded files may have changed while copying.
            copied,copied_hash=verify(temp,trust,identity,revocations,channel,minimum)
            require(copied_hash==manifest_hash,'distribution changed while staging')
            sync(temp)
            # Advancing before publication fails closed if disk errors interrupt staging; same-content retry is allowed.
            atomic(state,next_state);os.rename(temp,destination);sync(destination.parent)
        finally:
            if temp.exists():shutil.rmtree(temp)
    return {'directory':str(destination),'version':value['version'],'channel':channel,'sequence':value['sequence'],'manifest_sha256':manifest_hash,'package_sha256':value['assets']['native.tar.gz']['sha256'],'image_id':value['image_id'],'installed':False}


class HTTPSRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,request,fp,code,msg,headers,url):
        require(urllib.parse.urlsplit(url).scheme=='https','refusing HTTPS downgrade')
        return super().redirect_request(request,fp,code,msg,headers,url)


def origin(url):
    parsed=urllib.parse.urlsplit(url)
    require(parsed.scheme=='https' and parsed.hostname and not parsed.username and not parsed.password,'HTTPS URL without embedded credentials required')
    return (parsed.hostname.lower(),parsed.port or 443)


def bearer_token(path):
    # Secrets are independent operator inputs, never assets or CLI literal values.
    regular(path,4096)
    for item in (path,path.parent):
        st=item.stat();require(st.st_uid in (0,os.geteuid()) and not st.st_mode&0o022,'protected token file and parent required')
    require(not path.stat().st_mode&0o077,'token file must be private (0600 or 0400)')
    with input_file(path,4096) as stream:raw=b''.join(blocks(stream,4096))
    require(re.fullmatch(rb'[A-Za-z0-9._~+/-]+=*\n?',raw) is not None,'invalid bearer token file')
    return raw.rstrip(b'\n').decode('ascii')


class BearerAuth(urllib.request.BaseHandler):
    def __init__(self,url,token):self.origin=origin(url);self.token=token
    def https_request(self,request):
        require(origin(request.full_url)==self.origin,'authenticated redirect to another origin refused')
        request.add_unredirected_header('Authorization','Bearer '+self.token)
        return request
    http_request=https_request


def download(opener,url,path,limit):
    parsed=urllib.parse.urlsplit(url);require(parsed.scheme=='https' and parsed.hostname and not parsed.username and not parsed.password,'HTTPS URL without embedded credentials required')
    try:response=opener.open(url,timeout=30)
    except urllib.error.HTTPError as error:
        code=error.code;error.close()
        raise ValueError('HTTPS request failed with status '+str(code)) from None
    with response,path.open('xb') as out:
        require(urllib.parse.urlsplit(response.url).scheme=='https','HTTPS required')
        total=0
        while block:=response.read(min(1024*1024,limit-total+1)):
            total+=len(block);require(total<=limit,'download exceeds signed size/limit');out.write(block)


def fetch(url,destination,trust,identity,state,revocations=None,channel='testing',minimum=1,ca=None,token_file=None):
    context=ssl.create_default_context(cafile=str(ca) if ca else None)
    handlers=[HTTPSRedirect(),urllib.request.HTTPSHandler(context=context)]
    if token_file is not None:handlers.append(BearerAuth(url,bearer_token(token_file)))
    opener=urllib.request.build_opener(*handlers)
    require(url.endswith('/') and not urllib.parse.urlsplit(url).query and not urllib.parse.urlsplit(url).fragment,'distribution base URL must end in / without query/fragment')
    with tempfile.TemporaryDirectory(prefix='ugreen-download-') as tmp:
        bundle=Path(tmp)
        for name,limit in [('manifest.json',MAX_MANIFEST),('manifest.json.sig',65536)]:download(opener,url+name,bundle/name,limit)
        value,_=verify_signature(bundle,trust,identity,revocations)
        require(value['channel']==channel and value['sequence']>=minimum,'wrong channel or sequence')
        for name,info in value['assets'].items():download(opener,url+name,bundle/name,info['bytes'])
        return stage(bundle,destination,trust,identity,state,revocations,channel,minimum)


def source_archive(root,target):
    tracked=subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().split('\0')
    added=subprocess.check_output(['git','ls-files','--others','--exclude-standard','-z','backend','web','truenas'],cwd=root).decode().split('\0')
    names=sorted(set(n for n in tracked+added if n and n!='TRUENAS-PORT-PLAN.md'))
    with target.open('wb') as output,gzip.GzipFile(fileobj=output,mode='wb',filename='',mtime=0) as zipped,tarfile.open(fileobj=zipped,mode='w',format=tarfile.PAX_FORMAT) as archive:
        for name in names:
            path=root/name
            if not path.exists():continue # tracked deletion in a testing working tree
            require(path.is_file() and not path.is_symlink(),'source archive requires regular source files: '+name)
            data=path.read_bytes();entry=tarfile.TarInfo(name);entry.size=len(data);entry.mode=0o755 if path.stat().st_mode&0o100 else 0o644;archive.addfile(entry,io.BytesIO(data))


def build(package,image,output,key,channel,sequence,days):
    require(not output.exists() and not output.is_symlink() and output.parent.is_dir(),'new output directory required')
    require(1<=days<=90,'validity must be 1–90 days')
    root=Path(__file__).resolve().parents[2];manager=runpy.run_path(str(Path(__file__).with_name('manager.py')));packer=runpy.run_path(str(Path(__file__).with_name('pack.py')))
    meta,payload=manager['package'](package,file_digest(package))
    for name,data in payload.items():
        if name not in ('native/gt-tach','native/ugreen-nas'):
            require(data==(root/'truenas/native'/name.split('/',1)[1]).read_bytes(),'package scripts differ from checkout: '+name)
    require(packer['image_identity'](image,meta['image'])==meta['image_id'],'image archive does not match native release')
    commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip()
    dirty=bool(subprocess.check_output(['git','status','--porcelain','--untracked-files=normal'],cwd=root))
    require(channel!='stable' or not dirty,'stable release requires a clean committed checkout')
    # Signing keys must never enter either source or distribution archives.
    require(not key.resolve().is_relative_to(root),'signing key must be outside the checkout')
    temp=Path(tempfile.mkdtemp(prefix='.signed-release-',dir=output.parent))
    try:
        for name in TOOLS:shutil.copyfile(root/'truenas/release'/name,temp/name)
        shutil.copyfile(package,temp/'native.tar.gz');shutil.copyfile(image,temp/'image.tar.gz')
        shutil.copyfile(root/'LICENSE',temp/'LICENSE');shutil.copyfile(root/'truenas/release/README.md',temp/'OPERATOR-GUIDE.md')
        source_archive(root,temp/'source.tar.gz')
        (temp/'RELEASE.md').write_text(f"# TrueNAS {meta['version']} ({channel})\n\nTarget: {meta['model']}, TrueNAS {meta['truenas']}, Linux/amd64.\n\nSource commit: {commit}; working tree modified: {dirty}.\n\nImage: `{meta['image']}`; configuration ID: `{meta['image_id']}`.\n\nPhysical fan/LED/button observation and active-control validation remain pending. Verify with independently trusted signing keys before loading images or executing tools. See OPERATOR-GUIDE.md for installation, settings preservation, rollback and uninstall. Corresponding source and LICENSE are included.\n")
        issued=int(time.time());value={'schema':1,'namespace':NAMESPACE,'channel':channel,'sequence':sequence,'version':meta['version'],'issued':issued,'expires':issued+days*86400,'model':meta['model'],'truenas':meta['truenas'],'image':meta['image'],'image_id':meta['image_id'],'source':{'commit':commit,'dirty':dirty,'archive_sha256':file_digest(temp/'source.tar.gz')},'assets':{name:{'bytes':(temp/name).stat().st_size,'sha256':file_digest(temp/name)} for name in sorted(ASSETS)}}
        raw=canonical(value);descriptor(raw);(temp/'manifest.json').write_bytes(raw)
        signed=subprocess.run(['ssh-keygen','-Y','sign','-f',str(key),'-n',NAMESPACE],input=raw,capture_output=True,check=True,timeout=120)
        (temp/'manifest.json.sig').write_bytes(signed.stdout)
        os.rename(temp,output)
    finally:
        if temp.exists():shutil.rmtree(temp)
    return {'directory':str(output),'manifest_sha256':digest(raw),'channel':channel,'sequence':sequence,'version':meta['version'],'source_dirty':dirty}


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('action',choices=('build','verify','stage','fetch'));p.add_argument('bundle',type=Path,nargs='?')
    p.add_argument('--package',type=Path);p.add_argument('--image-archive',type=Path);p.add_argument('--output',type=Path);p.add_argument('--key',type=Path);p.add_argument('--sequence',type=int,default=1);p.add_argument('--days',type=int,default=30)
    p.add_argument('--trust',type=Path);p.add_argument('--identity');p.add_argument('--revocations',type=Path);p.add_argument('--channel',choices=('testing','stable'),default='testing');p.add_argument('--minimum-sequence',type=int,default=1);p.add_argument('--state',type=Path);p.add_argument('--url');p.add_argument('--ca',type=Path);p.add_argument('--token-file',type=Path)
    a=p.parse_args()
    require(a.token_file is None or a.action=='fetch','--token-file is only supported for fetch')
    if a.action=='build':
        require(all((a.package,a.image_archive,a.output,a.key)),'package, image archive, output and external key required');result=build(a.package,a.image_archive,a.output,a.key,a.channel,a.sequence,a.days)
    else:
        require(a.trust is not None and a.identity is not None,'independent trust file and signer identity required')
        if a.action=='verify':
            require(a.bundle is not None,'bundle required');v,h=verify(a.bundle,a.trust,a.identity,a.revocations,a.channel,a.minimum_sequence);result={'verified':True,'manifest_sha256':h,'version':v['version'],'channel':v['channel'],'sequence':v['sequence'],'image_id':v['image_id']}
        else:
            require(a.output is not None and a.state is not None,'new output directory and external acceptance state required')
            if a.action=='stage':require(a.bundle is not None,'bundle required');result=stage(a.bundle,a.output,a.trust,a.identity,a.state,a.revocations,a.channel,a.minimum_sequence)
            else:require(a.url is not None,'HTTPS base URL required');result=fetch(a.url,a.output,a.trust,a.identity,a.state,a.revocations,a.channel,a.minimum_sequence,a.ca,a.token_file)
    print(json.dumps(result,indent=2))

if __name__=='__main__':main()
