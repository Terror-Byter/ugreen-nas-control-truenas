#!/usr/bin/env python3
"""Reference-aware package/image cleanup and recoverable native uninstall."""
import argparse
import contextlib
import copy
import json
import os
from pathlib import Path
import re
import runpy
import stat
import uuid

support=runpy.run_path(str(Path(__file__).with_name('maintenance.py')))
m=support['m'];BASE=m['BASE'];require=m['require'];sha=m['sha'];canonical=m['canonical'];atomic=m['atomic']
FIELDS=('type','command','when','enabled','timeout','comment')


def journals():
    result={}
    for directory in ('deployments','uninstalls'):
        for path in sorted((BASE/directory).glob('*.json')):
            m['protected'](path);result[str(path)]=json.loads(path.read_text())
    return result


def registered_images():
    path=BASE/'assets/images.json'
    if not path.exists():return {}
    m['protected'](path);return json.loads(path.read_text())


def register_image(host,tag,identity):
    require(re.fullmatch(r'ugreen-nas-control-truenas:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}',tag),'only explicit UGREEN image tags may be registered')
    require(re.fullmatch('sha256:[0-9a-f]{64}',identity or ''),'exact image configuration ID required')
    require(host.image_id(tag)==identity,'image identity mismatch')
    images=registered_images();require(tag not in images or images[tag]==identity,'registered image tag was retargeted')
    images[tag]=identity;atomic(BASE/'assets/images.json',images)
    return {'tag':tag,'image_id':identity,'registered':True}


def assets_plan(host,keep=2):
    require(keep>=1,'retain at least one recent package')
    records=journals();references=[]
    for record in records.values():
        if record['phase']!='retired':references.extend(support['strings'](record))
    apps={app['id']:host.api('app.config',app['id']) for app in host.api('app.query')}
    references.extend(support['strings'](apps));references.extend(support['strings'](host.api('initshutdownscript.query')))
    # All Docker containers, including stopped and unrelated applications, protect their image ID.
    ids=host.run(['docker','ps','-aq','--no-trunc']).split()
    containers=json.loads(host.run(['docker','inspect',*ids])) if ids else []
    container_images={row['Id']:row['Image'] for row in containers};protected_ids=set(container_images.values())
    for root in [*BASE.glob('release-*'),*(BASE/'retired-releases').glob('release-*')]:
        if (root/'release.json').is_file():
            m['protected'](root/'release.json');references.extend(support['strings'](json.loads((root/'release.json').read_text())))
    packages=[]
    for directory in (BASE/'packages',BASE/'retired-packages'):
        for path in sorted(directory.glob('*.tar.gz')):
            m['protected'](path);require(path.is_file(),'regular package required')
            digest=sha(path.read_bytes());meta,_=m['package'](path,digest)
            packages.append({'path':str(path),'sha256':digest,'mtime':path.stat().st_mtime_ns,'bytes':path.stat().st_size,'image':meta['image'],'image_id':meta['image_id']})
    recent={row['sha256'] for row in sorted(packages,key=lambda r:r['mtime'],reverse=True)[:keep]}
    remove_packages=[];retain_packages=[]
    for row in packages:
        used=any(row['sha256'] in value or ('release-'+row['sha256'][:24]) in value for value in references)
        # Staged directories protect the matching package even when no startup task currently uses it.
        staged=any((directory/('release-'+row['sha256'][:24])).exists() for directory in (BASE,BASE/'retired-releases'))
        (retain_packages if used or staged or row['sha256'] in recent else remove_packages).append(row)
    references.extend(row['image'] for row in retain_packages);protected_ids.update(row['image_id'] for row in retain_packages)
    tags=registered_images();remove_images=[];retain_images=[]
    for tag,identity in sorted(tags.items()):
        try:actual=host.image_id(tag)
        except __import__('subprocess').CalledProcessError:continue # already removed; registry remains audit evidence
        require(actual==identity,'registered tag changed; inspect before cleanup: '+tag)
        used=identity in protected_ids or any(tag==value or identity==value for value in references)
        (retain_images if used else remove_images).append({'tag':tag,'image_id':identity})
    # Resolve references from every app, including tags not in this registry, to catch shared identities.
    for compose in apps.values():
        for service in compose.get('services',{}).values():
            if service.get('image'):
                try:protected_ids.add(host.image_id(service['image']))
                except __import__('subprocess').CalledProcessError:
                    # A remote image not loaded locally cannot share a loaded local image ID.
                    pass
    newly_protected=[row for row in remove_images if row['image_id'] in protected_ids]
    retain_images.extend(newly_protected);remove_images=[row for row in remove_images if row not in newly_protected]
    state={'keep':keep,'remove_packages':remove_packages,'retain_packages':retain_packages,'remove_images':remove_images,'retain_images':retain_images,
           'records':{p:sha(canonical(r)) for p,r in records.items()},'apps_sha256':sha(canonical(apps)),'containers':container_images,'registry':tags}
    return {'expected':sha(canonical(state)),**state}


def assets_apply(host,keep,expected,purge=False):
    plan=assets_plan(host,keep);require(plan['expected']==expected,'stale asset cleanup plan')
    trash=BASE/'retired-packages';trash.mkdir(mode=0o700,exist_ok=True);m['protected'](trash)
    changed=[]
    for row in plan['remove_packages']:
        path=Path(row['path'])
        if purge and path.parent==trash:path.unlink();changed.append(str(path))
        elif not purge and path.parent==BASE/'packages':
            target=trash/path.name;require(not target.exists(),'package quarantine name collision');os.rename(path,target);changed.append(str(target))
    removed=[]
    if purge:
        for row in plan['remove_images']:
            # Delete the exact registered tag, never force an image ID or run global prune.
            require(row in assets_plan(host,keep)['remove_images'],'image acquired a reference during cleanup')
            require(host.image_id(row['tag'])==row['image_id'],'image changed during cleanup')
            host.run(['docker','image','rm',row['tag']]);removed.append(row['tag'])
    for directory in (trash,BASE/'packages'):
        if directory.exists():
            fd=os.open(directory,os.O_RDONLY);os.fsync(fd);os.close(fd)
    return {'purged' if purge else 'quarantined':changed,'image_tags_removed':removed}


def export_registry():
    path=BASE/'assets/exports.json'
    if not path.exists():return {}
    m['protected'](path);return json.loads(path.read_text())


def register_export(path,tag,identity):
    require(path.parent==BASE/'image-exports' and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.tar\.gz',path.name),'owned image-exports/*.tar.gz path required')
    require(re.fullmatch(r'ugreen-nas-control-truenas:[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}',tag or ''),'explicit UGREEN image tag required')
    m['protected'](path)
    d=runpy.run_path(str(Path(__file__).with_name('distribution.py')))
    pack=runpy.run_path(str(Path(__file__).with_name('pack.py')))
    before=d['file_digest'](path)
    require(pack['image_identity'](path,tag)==identity,'export image identity mismatch')
    require(d['file_digest'](path)==before,'export changed during registration')
    row={'sha256':before,'bytes':path.stat().st_size,'image':tag,'image_id':identity}
    registry=export_registry();require(path.name not in registry or registry[path.name]==row,'registered export changed')
    registry[path.name]=row;atomic(BASE/'assets/exports.json',registry)
    return {'path':str(path),**row}


def exports_plan(host,keep=2):
    require(keep>=1,'retain at least one recent export')
    registry=export_registry();references=[];records=journals()
    for record in records.values():
        if record['phase']!='retired':references.extend(support['strings'](record))
    for root in [*BASE.glob('release-*'),*(BASE/'retired-releases').glob('release-*')]:
        if (root/'release.json').exists():
            m['protected'](root/'release.json');references.extend(support['strings'](json.loads((root/'release.json').read_text())))
    assets=assets_plan(host,keep)
    references.extend(support['strings'](assets['retain_packages']));references.extend(support['strings'](assets['retain_images']))
    protected_ids=set(assets['containers'].values())
    for app in host.api('app.query'):
        config=host.api('app.config',app['id']);references.extend(support['strings'](config))
        for service in config.get('services',{}).values():
            if service.get('image'):
                try:protected_ids.add(host.image_id(service['image']))
                except __import__('subprocess').CalledProcessError:pass
    references.extend(support['strings'](host.api('initshutdownscript.query')))
    d=runpy.run_path(str(Path(__file__).with_name('distribution.py')));rows=[]
    for name,info in sorted(registry.items()):
        require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.tar\.gz',name),'invalid export registry path')
        paths=[parent/name for parent in (BASE/'image-exports',BASE/'retired-image-exports') if (parent/name).exists() or (parent/name).is_symlink()]
        require(len(paths)<=1,'export quarantine name collision')
        if not paths:continue # purged registry entries remain audit history
        path=paths[0];m['protected'](path)
        require(d['file_digest'](path)==info['sha256'] and path.stat().st_size==info['bytes'],'registered export changed')
        rows.append({'path':str(path),**info,'mtime':path.stat().st_mtime_ns,'reasons':[]})
    newest=sorted(rows,key=lambda r:(Path(r['path']).parent==BASE/'image-exports',r['mtime'],r['path']),reverse=True)
    retained={r['path'] for r in newest[:keep]};protected=set()
    for row in newest:
        # Keep a reloadable archive for each referenced tag and identity, even if Docker already has it.
        key=(row['image'],row['image_id'])
        if row['image_id'] in protected_ids or row['image_id'] in references or row['image'] in references:
            if key not in protected:row['reasons'].append('runtime or recovery image');protected.add(key)
        if any(row['path'] in ref for ref in references):row['reasons'].append('explicit export reference')
        if row['path'] in retained:row['reasons'].append('recent export')
    result={'keep':keep,'registry':registry,'assets_expected':assets['expected'],'references_sha256':sha(canonical(references)),'protected_image_ids':sorted(protected_ids),'retain':[r for r in rows if r['reasons']],'remove':[r for r in rows if not r['reasons']]}
    return {'expected':sha(canonical(result)),**result}


def exports_apply(host,keep,expected,purge=False):
    plan=exports_plan(host,keep);require(plan['expected']==expected,'stale export cleanup plan')
    trash=BASE/'retired-image-exports';trash.mkdir(mode=0o700,exist_ok=True);m['protected'](trash)
    receipt={'phase':'prepared','action':'purge' if purge else 'quarantine','expected':expected,'candidates':plan['remove'],'changed':[]}
    record=BASE/'export-cleanups'/(uuid.uuid4().hex+'.json');atomic(record,receipt)
    for row in plan['remove']:
        path=Path(row['path'])
        if purge and path.parent==trash:path.unlink();receipt['changed'].append(str(path))
        elif not purge and path.parent==BASE/'image-exports':
            target=trash/path.name;require(not target.exists(),'export quarantine collision');os.rename(path,target);receipt['changed'].append(str(target))
    for parent in (trash,BASE/'image-exports'):
        if parent.exists():
            fd=os.open(parent,os.O_RDONLY);os.fsync(fd);os.close(fd)
    receipt['phase']='complete';atomic(record,receipt);return receipt


def distributions_plan(host,trust,identity,state,keep=2,channel='testing'):
    """Conservative cleanup: authenticated bundles only; runtime/package references win."""
    require(keep>=1,'retain at least one recent signed distribution')
    d=runpy.run_path(str(Path(__file__).with_name('distribution.py')))
    m['protected'](state);accepted=json.loads(state.read_text())
    require(accepted.get('schema')==1 and isinstance(accepted.get('channels'),dict),'invalid acceptance checkpoint')
    records=journals();references=[str(Path(__file__).resolve())]
    for record in records.values():
        if record['phase']!='retired':references.extend(support['strings'](record))
    references.extend(support['strings'](host.api('initshutdownscript.query')))
    for app in host.api('app.query'):references.extend(support['strings'](host.api('app.config',app['id'])))
    rows=[]
    for directory in (BASE/'distributions',BASE/'retired-distributions'):
        if not directory.exists():continue
        m['protected'](directory)
        for path in sorted(directory.iterdir()):
            m['protected'](path);require(path.is_dir(),'unexpected distribution entry')
            value,h=d['verify'](path,trust,identity,channel=channel,allow_expired=True)
            package=value['assets']['native.tar.gz']['sha256']
            reasons=[]
            if any(v.get('manifest_sha256')==h for v in accepted['channels'].values()):reasons.append('accepted checkpoint')
            if any(str(path) in ref or package in ref or 'release-'+package[:24] in ref for ref in references):reasons.append('runtime or recovery reference')
            if any((parent/('release-'+package[:24])).exists() for parent in (BASE,BASE/'retired-releases')):reasons.append('retained native release')
            rows.append({'path':str(path),'manifest_sha256':h,'sequence':value['sequence'],'bytes':sum(p.stat().st_size for p in path.iterdir()),'reasons':reasons})
    recent={r['manifest_sha256'] for r in sorted(rows,key=lambda r:r['sequence'],reverse=True)[:keep]}
    for row in rows:
        if row['manifest_sha256'] in recent:row['reasons'].append('recent distribution')
    result={'keep':keep,'channel':channel,'identity':identity,'checkpoint':accepted,'records':{p:sha(canonical(r)) for p,r in records.items()},'references_sha256':sha(canonical(references)),'retain':[r for r in rows if r['reasons']],'remove':[r for r in rows if not r['reasons']]}
    return {'expected':sha(canonical(result)),**result}


def distributions_apply(host,trust,identity,state,keep,channel,expected,purge=False):
    # Serialize with stage/fetch as well as the caller's native maintenance lock.
    import fcntl
    import shutil
    m['protected'](state)
    fd=os.open(str(state)+'.lock',os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600)
    with os.fdopen(fd,'r+') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        plan=distributions_plan(host,trust,identity,state,keep,channel)
        require(plan['expected']==expected,'stale signed distribution cleanup plan')
        trash=BASE/'retired-distributions';trash.mkdir(mode=0o700,exist_ok=True);m['protected'](trash)
        changed=[]
        receipt_path=BASE/'distribution-cleanups'/(uuid.uuid4().hex+'.json')
        proofs={row['manifest_sha256']:{name:(Path(row['path'])/name).read_text() for name in ('manifest.json','manifest.json.sig')} for row in plan['remove']}
        receipt={'action':'purge' if purge else 'quarantine','phase':'prepared','expected':expected,'candidates':plan['remove'],'signed_manifests':proofs,'changed':changed}
        atomic(receipt_path,receipt)
        for row in plan['remove']:
            path=Path(row['path'])
            if purge and path.parent==trash:
                # Root-only flat verified directories; never traverse unknown nested content.
                require(all(p.is_file() and not p.is_symlink() for p in path.iterdir()),'unexpected distribution content')
                shutil.rmtree(path);changed.append(row)
            elif not purge and path.parent==BASE/'distributions':
                target=trash/path.name;require(not target.exists(),'distribution quarantine collision')
                os.rename(path,target);changed.append(row)
        for parent in (trash,BASE/'distributions'):
            if parent.exists():
                fd=os.open(parent,os.O_RDONLY);os.fsync(fd);os.close(fd)
        receipt.update(phase='complete',changed=changed)
        atomic(receipt_path,receipt)
        return receipt


def uninstall_plan(host,app):
    before=host.snapshot(app);require(before['app'] is not None and len(before['tasks'])==4,'complete installed app and native task set required')
    host.check_retained_image(before)
    for service in before['app'].get('services',{}).values():
        for volume in service.get('volumes',[]):
            require(isinstance(volume,dict) and volume.get('type') in ('bind','tmpfs'),'uninstall requires explicit bind/RAM mounts; migrate named or anonymous volumes first')
    m['service_selection']({k:t['command'] for k,t in before['tasks'].items()},before['optional'],m['config_values']())
    peers={r['id']:host.api('app.config',r['id']) for r in host.api('app.query') if r['id']!=app}
    for config in peers.values():
        require(not any(str(BASE/'api') in s or '/run/ugreen-nas-monitor' in s for s in support['strings'](config)),'another app uses the native services; remove or migrate it first')
    for path,record in journals().items():
        require(record['phase'] not in ('applying','rolling-back','rollback-failed','uninstalling','recovering','recovery-failed') and not (Path(path).parent==BASE/'uninstalls' and record['phase']=='prepared'),'recover pending operation before uninstall')
    state={'before':before,'peers':peers}
    return {'expected':sha(canonical(state)),'app':app,'settings':'retained','tls':'retained','images':'retained','native_tasks':'removed','before':before}


def remove_extension(host):
    source=m['EXTENSION'].parent;runtime=Path('/run/ugreen-native-alert-extension/source')
    if runtime.exists() and source.samefile(runtime):
        host.run(['umount',str(source)]);host.run(['systemctl','restart','middlewared'],timeout=120)


def uninstall(host,app,expected):
    plan=uninstall_plan(host,app);require(plan['expected']==expected,'stale uninstall plan')
    record={'schema':1,'phase':'prepared','app_name':app,'before':plan['before'],'tool_sha256':sha(Path(__file__).read_bytes())}
    path=BASE/'uninstalls'/(uuid.uuid4().hex+'.json');atomic(path,record)
    print(json.dumps({'transaction':str(path)}),flush=True)
    mutated=False
    try:
        record['phase']='uninstalling';atomic(path,record);mutated=True
        host.stop()
        # The existing normal stop hook restores firmware ownership before collectors stop.
        tasks = host.owned_tasks()
        require(tasks == record['before']['tasks'], 'owned startup tasks changed while stopping native services')
        for task in tasks.values():host.api('initshutdownscript.delete',task['id'])
        host.app_set(app,None);remove_extension(host)
        after=host.snapshot(app,partial=True)
        require(after['app'] is None and not after['tasks'],'app/tasks remain after uninstall')
        require(all(host.unit(n)=='inactive' for n in m['UNITS']),'native service remains active')
        require(after['settings']==record['before']['settings'],'settings changed during uninstall')
        host.check_retained_image(record['before'])
        require(m['access_hashes'](record['before']['app'],host.config_dir(record['before']['app']))==record['before']['tls'],'TLS/access files changed')
        socket=BASE/'api/admin.sock'
        if socket.exists():require(stat.S_ISSOCK(socket.lstat().st_mode),'unexpected admin socket entry');socket.unlink()
        record['phase']='uninstalled';atomic(path,record)
    except BaseException:
        if mutated:
            try:recover(host,path)
            except BaseException:
                record['phase']='recovery-failed'
                with contextlib.suppress(OSError):atomic(path,record)
        raise
    return {'phase':'uninstalled','transaction':str(path),'data':'retained','recovery':'available'}


def check_recovery_tasks(current,before):
    for role,task in current.items():
        require(role in before and all(key in task and task[key]==before[role][key] for key in FIELDS),'owned task changed since uninstall')


def recovery_plan(host,path):
    require(path.parent==BASE/'uninstalls' and re.fullmatch('[0-9a-f]{32}\\.json',path.name),'owned uninstall journal required')
    m['protected'](path);raw=path.read_bytes();record=json.loads(raw)
    require(record['schema']==1 and record['phase'] in ('prepared','uninstalling','uninstalled','recovering','recovery-failed'),'uninstall is not recoverable')
    m['ensure_task_root'](record['before']['tasks'])
    current=host.snapshot(record['app_name'],partial=True)
    host.check_retained_image(record['before'])
    require(current['settings']==record['before']['settings'],'settings changed since uninstall; preserve and reconcile before recovery')
    require(m['access_hashes'](record['before']['app'],host.config_dir(record['before']['app']))==record['before']['tls'],'TLS changed since uninstall')
    require(current['app'] is None or current['app']==record['before']['app'],'app changed since uninstall')
    check_recovery_tasks(current['tasks'],record['before']['tasks'])
    return {'expected':sha(canonical({'journal':sha(raw),'current':current})),'transaction':str(path),'record':record}


def recover(host,path,expected=None):
    plan=recovery_plan(host,path)
    if expected is not None:require(plan['expected']==expected,'stale uninstall recovery plan')
    record=plan['record'];before=record['before'];record['phase']='recovering';atomic(path,record)
    try:
        host.stop();current=host.owned_tasks(complete=False)
        check_recovery_tasks(current,before['tasks'])
        for role,old in before['tasks'].items():
            if role not in current:current[role]=host.api('initshutdownscript.create',{k:old[k] for k in FIELDS})
        # Record validated ID rebinding so older release rollback records still work after recreation.
        aliases_path=BASE/'task-rebindings.json'
        if aliases_path.exists():m['protected'](aliases_path)
        aliases=json.loads(aliases_path.read_text()) if aliases_path.exists() else {'schema':1,'roles':{}}
        require(aliases.get('schema')==1,'unknown task mapping schema')
        for role,old in before['tasks'].items():
            group=aliases['roles'].setdefault(role,{})
            new=current[role]['id']
            for source,target in list(group.items()):
                if target==old['id']:group[source]=new
            group[str(old['id'])]=new
            aliases['roles'][role]={source:target for source,target in group.items() if source!=str(target)}
        atomic(aliases_path,aliases);record['restored_task_ids']={k:t['id'] for k,t in current.items()};atomic(path,record)
        commands={k:t['command'] for k,t in before['tasks'].items()}
        host.start(commands,before['optional']);host.settle();host.app_set(record['app_name'],before['app'])
        host.health(record['app_name'],before['app'],commands,before['image_id'])
        after=host.snapshot(record['app_name']);normalized=copy.deepcopy(before)
        for role,task in normalized['tasks'].items():task['id']=current[role]['id']
        require(after==normalized,'uninstall recovery state differs')
        record.update(phase='recovered',after=after);atomic(path,record)
    except BaseException:
        record['phase']='recovery-failed'
        with contextlib.suppress(OSError):atomic(path,record)
        raise
    return {'phase':'recovered','transaction':str(path),'task_ids':record['restored_task_ids']}


@contextlib.contextmanager
def lifecycle_root(value):
    global BASE
    previous=BASE
    with support['maintenance_root'](value) as selected:
        if value is not None:
            BASE=selected
        try:
            yield BASE
        finally:
            BASE=previous


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('action',choices=('register-export','exports-plan','exports-quarantine','exports-purge','distributions-plan','distributions-quarantine','distributions-purge','status','register-image','assets-plan','assets-quarantine','assets-purge','uninstall-plan','uninstall','recover-plan','recover','retire-plan','retire'))
    p.add_argument('target',nargs='?');p.add_argument('--image-id');p.add_argument('--expected');p.add_argument('--keep',type=int,default=2);p.add_argument('--app',default='ugreen-nas-monitor')
    p.add_argument('--image');p.add_argument('--trust',type=Path);p.add_argument('--identity');p.add_argument('--state',type=Path);p.add_argument('--channel',choices=('testing','stable'),default='testing')
    p.add_argument('--native-root',help='use the root supplied to the installer')
    args=p.parse_args();require(os.geteuid()==0,'run as root');require(re.fullmatch('[a-z0-9][a-z0-9-]{0,60}',args.app),'invalid app name')
    with lifecycle_root(args.native_root):
        run_action(args)


def run_action(args):
    host=m['Host']()
    with support['maintenance_lock']():
        if args.action=='register-export':
            require(args.target is not None,'export path required');result=register_export(Path(args.target),args.image,args.image_id)
        elif args.action=='exports-plan':result=exports_plan(host,args.keep)
        elif args.action.startswith('exports-'):result=exports_apply(host,args.keep,args.expected,purge=args.action=='exports-purge')
        elif args.action.startswith('distributions-'):
            require(args.trust is not None and args.identity is not None and args.state is not None,'independent trust, identity and acceptance state required')
            if args.action=='distributions-plan':result=distributions_plan(host,args.trust,args.identity,args.state,args.keep,args.channel)
            else:result=distributions_apply(host,args.trust,args.identity,args.state,args.keep,args.channel,args.expected,purge=args.action=='distributions-purge')
        elif args.action=='status':
            current=host.snapshot(args.app,partial=True)
            result={'app':args.app,'installed':current['app'] is not None,'image_id':current['image_id'],'task_ids':{k:t['id'] for k,t in current['tasks'].items()},'services':current['optional'],'uninstalls':[{'transaction':p,'phase':r['phase']} for p,r in journals().items() if Path(p).parent==BASE/'uninstalls']}
        elif args.action=='register-image':result=register_image(host,args.target,args.image_id)
        elif args.action=='assets-plan':result=assets_plan(host,args.keep)
        elif args.action.startswith('assets-'):result=assets_apply(host,args.keep,args.expected,purge=args.action=='assets-purge')
        elif args.action=='uninstall-plan':result={k:v for k,v in uninstall_plan(host,args.app).items() if k!='before'}
        elif args.action=='uninstall':result=uninstall(host,args.app,args.expected)
        else:
            require(args.target is not None,'journal required');path=Path(args.target)
            if args.action=='recover-plan':result={k:v for k,v in recovery_plan(host,path).items() if k!='record'}
            elif args.action=='recover':require(args.expected is not None,'--expected required');result=recover(host,path,args.expected)
            else:
                require(path.parent==BASE/'uninstalls','uninstall journal required');m['protected'](path);raw=path.read_bytes();record=json.loads(raw)
                require(record['phase'] in ('uninstalled','recovered'),'pending uninstall cannot be retired')
                result={'expected':sha(raw),'transaction':str(path),'effect':'give up uninstall recovery; retain audit record'}
                if args.action=='retire':require(args.expected==sha(raw),'stale retirement plan');record.update(retired_phase=record['phase'],phase='retired');atomic(path,record)
        print(json.dumps(result,indent=2))

if __name__=='__main__':main()
