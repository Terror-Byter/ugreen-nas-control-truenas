#!/usr/bin/env python3
"""Offline settings transfer and reference-aware release cleanup. Requires manager.py beside this file."""
import argparse
import base64
import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import stat
import tempfile
import uuid

m=runpy.run_path(str(Path(__file__).with_name('manager.py')))
require=m['require'];sha=m['sha'];canonical=m['canonical'];BASE=m['BASE']


def settings_document(source):
    require(source.is_dir() and not source.is_symlink(),'settings directory required')
    files={};total=0
    for p in sorted(source.rglob('*')):
        info=p.lstat();require(not p.is_symlink(),'settings symlinks are unsupported')
        if p.is_dir():continue
        require(stat.S_ISREG(info.st_mode),'settings must contain only directories and regular files')
        name=p.relative_to(source).as_posix()
        if name=='.settings.lock':continue
        data=p.read_bytes();total+=len(data)
        require(len(files)<4096 and total<=16*1024*1024,'settings transfer exceeds limits')
        files[name]={'data':base64.b64encode(data).decode(),'sha256':sha(data),'executable':bool(info.st_mode&0o100)}
    document={'schema':1,'kind':'ugreen-native-settings','files':files}
    decode(document)
    return document


def decode(document):
    # Schema 0 was a flat filename -> base64 map; upgrade its envelope, never profile semantics.
    require(isinstance(document,dict) and document.get('schema') in (0,1),'unsupported settings transfer schema')
    require(document.get('kind')=='ugreen-native-settings','not a settings transfer')
    require(set(document)=={'schema','kind','files'},'unknown settings envelope fields')
    files=document['files'];require(isinstance(files,dict) and 0<len(files)<=4096,'invalid settings file count')
    result={};total=0
    for name,value in files.items():
        require(isinstance(name,str) and re.fullmatch(r'[A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)*',name) and all(p not in ('.','..') for p in name.split('/')) and name!='.settings.lock','unsafe settings path')
        if document['schema']==0:value={'data':value,'executable':False}
        require(isinstance(value,dict) and isinstance(value.get('executable'),bool),'invalid settings entry')
        data=base64.b64decode(value['data'],validate=True);total+=len(data)
        require(total<=16*1024*1024,'settings transfer exceeds limits')
        if document['schema']==1:require(set(value)=={'data','sha256','executable'} and sha(data)==value['sha256'],'settings digest mismatch')
        result[name]=(data,value['executable'])
    require('fan.cfg' in result,'fan.cfg required')
    # Unknown future native fan schemas must not be silently interpreted as v2.
    fan=result['fan.cfg'][0].decode('utf-8')
    versions=re.findall(r'^\s*cfg_version\s*=\s*[\"\x27]?([^\"\x27\s]+)',fan,re.M)
    require(not versions or versions[-1] in ('1','2'),'unsupported native fan settings version')
    for name in result:
        require(not any(parent.as_posix() in result for parent in Path(name).parents if parent!=Path('.')),'settings file/directory collision')
    return result


def import_plan(archive,digest,target):
    raw=archive.read_bytes();require(len(raw)<=24*1024*1024 and sha(raw)==digest,'settings archive digest mismatch or too large')
    document=json.loads(raw,object_pairs_hook=m['unique']);files=decode(document)
    require(target.is_absolute() and not target.exists() and not target.is_symlink(),'import destination must be new and absolute')
    require(target.parent.is_dir(),'destination parent must exist')
    state={'archive_sha256':digest,'destination':str(target),'files':{n:{'sha256':sha(d),'executable':x} for n,(d,x) in files.items()},'from_schema':document['schema'],'to_schema':1}
    return {'expected':sha(canonical(state)),**state},files


def import_settings(archive,digest,target,expected):
    plan,files=import_plan(archive,digest,target);require(plan['expected']==expected,'stale settings import plan')
    m['protected'](target.parent)
    temp=Path(tempfile.mkdtemp(prefix='.settings-import-',dir=target.parent))
    try:
        for name,(data,executable) in files.items():
            p=temp/name;p.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
            # mkdir(parents=True) may create intermediate directories with umask defaults.
            for parent in p.parents:
                if parent==temp.parent:break
                parent.chmod(0o700)
            with p.open('xb') as stream:stream.write(data);stream.flush();os.fsync(stream.fileno())
            p.chmod(0o700 if executable else 0o600)
        for directory in sorted((p for p in temp.rglob('*') if p.is_dir()),key=lambda p:len(p.parts),reverse=True):
            fd=os.open(directory,os.O_RDONLY);os.fsync(fd);os.close(fd)
        fd=os.open(temp,os.O_RDONLY);os.fsync(fd);os.close(fd)
        # A separate lock serializes destination creation by this tool; never replace an existing directory.
        require(not target.exists() and not target.is_symlink(),'destination appeared during import')
        os.rename(temp,target)
        fd=os.open(target.parent,os.O_RDONLY);os.fsync(fd);os.close(fd)
    finally:
        if temp.exists():shutil.rmtree(temp)
    return {'destination':str(target),'files':len(files),'schema':1,'services_started':False}


def strings(value):
    if isinstance(value,str):yield value
    elif isinstance(value,dict):
        for item in value.values():yield from strings(item)
    elif isinstance(value,list):
        for item in value:yield from strings(item)


def cleanup_plan(host,keep=2):
    require(keep>=1,'retain at least one recent release')
    references=list(strings(host.api('initshutdownscript.query')))
    for app in host.api('app.query'):references.extend(strings(host.api('app.config',app['id'])))
    for unit in m['UNITS']:
        references.append(host.run(['systemctl','show',unit if '.' in unit else unit+'.service','-p','WorkingDirectory','-p','ExecStart','-p','ExecStop']))
    records={}
    for p in sorted([*(BASE/'deployments').glob('*.json'),*(BASE/'uninstalls').glob('*.json')]):
        record=json.loads(p.read_text());records[str(p)]=sha(p.read_bytes())
        if record['phase']!='retired':references.extend(strings(record))
    releases=[]
    for root in [*BASE.glob('release-*'),*(BASE/'retired-releases').glob('release-*')]:
        if not re.fullmatch(r'release-[0-9a-f]{24}',root.name):continue
        m['protected'](root);require(root.is_dir(),'release must be a directory')
        meta=json.loads((root/'release.json').read_text());files={}
        for p in root.rglob('*'):
            m['protected'](p)
            require(p.is_dir() or p.is_file(),'unexpected release entry')
            if p.is_file():files[str(p.relative_to(root))]=sha(p.read_bytes())
        require(set(files)==set(meta['files'])|{'release.json','native/manifest.json','admin/manifest.json'},'unexpected release files; inspect before cleanup')
        require(all(files.get(name)==digest for name,digest in meta['files'].items()),'release changed; inspect before cleanup')
        releases.append({'path':str(root),'mtime':root.stat().st_mtime_ns,'files':files})
    # Prefer keeping usable releases in place. Quarantine only fills unused
    # retention slots; a newer quarantined directory cannot crowd out a live one.
    ranked=sorted(releases,key=lambda r:(Path(r['path']).parent==BASE,r['mtime'],r['path']),reverse=True)
    newest={r['path'] for r in ranked[:keep]}
    protected=[];remove=[]
    for release in releases:
        used=any(str(BASE/Path(release['path']).name) in value or release['path'] in value for value in references)
        (protected if used or release['path'] in newest else remove).append(release)
    state={'retain_recent':keep,'remove':sorted(remove,key=lambda r:r['path']),'protected':sorted(protected,key=lambda r:r['path']),'records':records,'references_sha256':sha(canonical(sorted({match for value in references for match in re.findall(re.escape(str(BASE))+r'/release-[0-9a-f]{24}(?![0-9a-f])',value)})))}
    return {'expected':sha(canonical(state)),**state}


def cleanup(host,keep,expected,purge=False):
    plan=cleanup_plan(host,keep);require(plan['expected']==expected,'stale cleanup plan')
    # Reversible quarantine first. Data remains until a separate operator purge decision.
    moved=[]
    trash=BASE/'retired-releases';trash.mkdir(mode=0o700,exist_ok=True);m['protected'](trash)
    for item in plan['remove']:
        root=Path(item['path']);target=trash/root.name
        if purge:
            if root.parent==trash:shutil.rmtree(root);moved.append(str(root))
        elif root.parent==BASE:
            require(not target.exists(),'quarantine destination exists')
            os.rename(root,target);moved.append(str(target))
    fd=os.open(BASE,os.O_RDONLY);os.fsync(fd);os.close(fd)
    fd=os.open(trash,os.O_RDONLY);os.fsync(fd);os.close(fd)
    return {'deleted' if purge else 'quarantined':moved}


def retirement(path,expected=None):
    require(path.parent==BASE/'deployments' and re.fullmatch('[0-9a-f]{32}\\.json',path.name),'owned transaction required')
    m['protected'](path);raw=path.read_bytes();record=json.loads(raw)
    require(record.get('schema') in (1,2) and record['phase'] in ('applied','rolled-back','aborted'),'transaction cannot be retired')
    plan={'transaction':str(path),'phase':record['phase'],'release':record.get('release'),'expected':sha(raw),'effect':'disable rollback for this transaction; retain journal'}
    if expected is not None:
        require(expected==plan['expected'],'stale retirement plan');record.update(retired_phase=record['phase'],phase='retired');m['atomic'](path,record)
    return plan



def settings_activation(host,source,expected=None):
    require(source.is_absolute() and source.parent==BASE and source.name.startswith('settings-import-'),'use an imported settings-import-* directory directly below the native root')
    m['protected'](source)
    require(all(host.unit(n)=='inactive' for n in m['UNITS']),'stop native services before settings activation')
    current=BASE/'settings';before=settings_document(current);incoming=settings_document(source)
    state={'source':str(source),'before':sha(canonical(before)),'incoming':sha(canonical(incoming))}
    plan={'expected':sha(canonical(state)),**state,'services_started':False}
    if expected is None:return plan
    require(expected==plan['expected'],'stale settings activation plan')
    backup=BASE/('settings-backup-'+uuid.uuid4().hex)
    record=BASE/'settings-transfers'/(uuid.uuid4().hex+'.json')
    journal={'schema':1,'phase':'prepared','source':str(source),'backup':str(backup),**state}
    m['atomic'](record,journal)
    os.rename(current,backup)
    try:os.rename(source,current)
    except BaseException:os.rename(backup,current);raise
    # If interrupted here, journal + retained directories allow recovery without data loss.
    fd=os.open(BASE,os.O_RDONLY);os.fsync(fd);os.close(fd)
    journal['phase']='applied';m['atomic'](record,journal)
    return {**plan,'backup':str(backup),'journal':str(record),'services_started':False}


def recover_settings(host,path,expected=None):
    require(path.parent==BASE/'settings-transfers','settings transfer journal required')
    m['protected'](path);raw=path.read_bytes();record=json.loads(raw)
    require(record['schema']==1 and record['phase'] in ('prepared','applied'),'settings transfer is not recoverable')
    require(all(host.unit(n)=='inactive' for n in m['UNITS']),'stop native services before settings recovery')
    current=BASE/'settings';source=Path(record['source']);backup=Path(record['backup'])
    require(source.parent==BASE and source.name.startswith('settings-import-') and backup.parent==BASE and backup.name.startswith('settings-backup-'),'invalid recovery paths')
    digests={str(p):sha(canonical(settings_document(p))) if p.exists() else None for p in (current,source,backup)}
    token=sha(canonical({'journal':sha(raw),'directories':digests}))
    if expected is None:return {'expected':token,'transaction':str(path),'services_started':False}
    require(token==expected,'stale settings recovery plan')
    if backup.exists():
        require(digests[str(backup)]==record['before'],'backup changed since migration')
        if current.exists():
            require(digests[str(current)]==record['incoming'] and not source.exists(),'settings changed after migration; export and reconcile first')
            os.rename(current,source)
        os.rename(backup,current)
    else:
        require(digests[str(current)]==record['before'],'original settings unavailable')
    record['phase']='rolled-back';m['atomic'](path,record)
    fd=os.open(BASE,os.O_RDONLY);os.fsync(fd);os.close(fd)
    return {'phase':'rolled-back','services_started':False}

@contextlib.contextmanager
def maintenance_root(value):
    global BASE
    previous=BASE
    with m['configured_native_root'](value) as selected:
        if value is not None:
            BASE=selected
        try:
            yield BASE
        finally:
            BASE=previous


@contextlib.contextmanager
def maintenance_lock():
    with m['exclusive_host_operation'](), contextlib.ExitStack() as stack:
        BASE.mkdir(mode=0o700,exist_ok=True);m['protected'](BASE)
        paths=[BASE/'.release.lock']
        if (BASE/'settings').exists():paths.append(BASE/'settings/.settings.lock')
        for path in paths:
            fd=os.open(path,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600)
            stream=stack.enter_context(os.fdopen(fd,'r+'));fcntl.flock(stream,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('action',choices=('settings-export','settings-plan','settings-import','settings-activate-plan','settings-activate','settings-recover-plan','settings-recover','cleanup-plan','cleanup','purge','retire-plan','retire'))
    p.add_argument('path',type=Path,nargs='?');p.add_argument('--output',type=Path);p.add_argument('--destination',type=Path);p.add_argument('--sha256');p.add_argument('--expected');p.add_argument('--keep',type=int,default=2)
    p.add_argument('--native-root',help='use the root supplied to the installer')
    args=p.parse_args();require(os.geteuid()==0,'run as root')
    with maintenance_root(args.native_root):
        run_action(args)


def run_action(args):
    with maintenance_lock():
        if args.action=='settings-export':
            require(args.path is not None and args.output is not None,'source and --output required');m['protected'](args.path);m['protected'](args.output.parent)
            # Live canonical settings are covered by m.locks; other sources are offline.
            data=canonical(settings_document(args.path))
            fd=os.open(args.output,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
            with os.fdopen(fd,'wb') as out:out.write(data);out.flush();os.fsync(out.fileno())
            result={'archive':str(args.output),'sha256':sha(data),'schema':1}
        elif args.action.startswith('settings-recover'):
            require(args.path is not None,'journal required')
            if args.action=='settings-recover':require(args.expected is not None,'--expected required')
            result=recover_settings(m['Host'](),args.path,args.expected if args.action=='settings-recover' else None)
        elif args.action.startswith('settings-activate'):
            require(args.path is not None,'imported directory required')
            if args.action=='settings-activate':require(args.expected is not None,'--expected required')
            result=settings_activation(m['Host'](),args.path,args.expected if args.action=='settings-activate' else None)
        elif args.action.startswith('settings-'):
            require(args.path is not None and args.destination is not None,'archive and --destination required')
            if args.action=='settings-plan':result=import_plan(args.path,args.sha256,args.destination)[0]
            else:
                require(args.expected is not None,'--expected required');result=import_settings(args.path,args.sha256,args.destination,args.expected)
        elif args.action.startswith('retire'):
            require(args.path is not None,'transaction required')
            if args.action=='retire':require(args.expected is not None,'--expected required')
            result=retirement(args.path,args.expected if args.action=='retire' else None)
        else:
            host=m['Host']()
            if args.action=='cleanup-plan':result=cleanup_plan(host,args.keep)
            else:result=cleanup(host,args.keep,args.expected,purge=args.action=='purge')
        print(json.dumps(result,indent=2))

if __name__=='__main__':main()
