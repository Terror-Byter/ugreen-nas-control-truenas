"""Interactive terminal entry point for the complete standalone TrueNAS port."""
import argparse
import hashlib
import json
import os
import platform
import re
import runpy
import subprocess
import sys
from pathlib import Path

FILES = (
    'install.sh', 'terminal.py', 'installer/manager.py', 'installer/prepare.py',
    'native-release.tar.gz', 'dashboard-image.tar.gz',
)
APP = 'ugreen-nas-monitor'
HEX = re.compile(r'[a-f0-9]{64}')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def protected(path):
    for name in (path, *path.parents):
        info = name.lstat()
        require(not name.is_symlink() and info.st_uid == 0 and not info.st_mode & 0o022,
                'not a protected root-owned path: ' + str(name))


def digest(path):
    with path.open('rb') as handle:
        return hashlib.file_digest(handle, 'sha256').hexdigest()


def verify(root, expected, protect=protected):
    require(HEX.fullmatch(expected or ''), 'provide the trusted release manifest SHA-256')
    manifest = root / 'INSTALL-MANIFEST.json'
    protect(manifest)
    require(manifest.is_file() and manifest.stat().st_size <= 32768 and digest(manifest) == expected,
            'release manifest SHA-256 mismatch')
    records = json.loads(manifest.read_text())
    require(isinstance(records, dict) and set(records) == set(FILES), 'incomplete or unexpected release manifest')
    for name in FILES:
        path = root / name
        protect(path)
        require(path.is_file() and isinstance(records[name], str) and HEX.fullmatch(records[name])
                and digest(path) == records[name], 'SHA-256 mismatch: ' + name)
    return records


def command(args, capture=False, timeout=900):
    p = subprocess.run(list(map(str,args)), check=True, text=True, timeout=timeout,
                       stdout=subprocess.PIPE if capture else None)
    return p.stdout if capture else None


def json_reply(run, args):
    return json.loads(run(args, capture=True))


def confirm(word, prompt=input):
    return prompt(f'Type {word} to continue, or press Enter to cancel: ').strip() == word


def workflow(args, bundle, records, run=command, prompt=input, display=print,
             mount=Path('/mnt'), protect=protected, model_file=Path('/sys/class/dmi/id/product_name')):
    scripts = bundle / 'installer'
    package = bundle / 'native-release.tar.gz'
    pkg_hash = records[package.name]
    manager = ['/usr/bin/python3','-I','-B',scripts/'manager.py']
    def m(action, *tail):
        return [*manager,action,*tail,'--native-root',native]
    if args.action in ('rollback','status'):
        native = Path(args.native_root)
        if args.action == 'status':
            run(m('status'))
            return True
        plan = json_reply(run,m('rollback-plan',args.transaction))
        require(HEX.fullmatch(plan.get('expected','')), 'manager did not return a valid rollback plan')
        display(json.dumps(plan,indent=2))
        if not confirm('ROLLBACK',prompt):
            display('Cancelled. Nothing was rolled back.')
            return False
        run(m('rollback',args.transaction,'--expected',plan['expected']))
        return True

    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,79}',args.pool), 'invalid pool name')
    require(1024 <= args.port <= 65535, 'choose an HTTPS port from 1024 to 65535')
    pool = mount / args.pool
    base = pool / 'UGREEN-NAS-Control'
    native, data = base / 'native', base / 'dashboard'
    protect(pool)
    require(pool.is_dir() and not pool.is_symlink(), 'the pool must already be mounted')
    require(run(['zpool','list','-H','-o','name,health',args.pool],capture=True).split() == [args.pool,'ONLINE'],
            'the selected ZFS pool must be ONLINE')
    require(platform.machine() == 'x86_64' and model_file.read_text().strip() == 'DXP4800 GT',
            'only the verified x86-64 DXP4800 GT is supported by this installer')
    require(run(['midclt','call','system.version'],capture=True).strip() == 'TrueNAS-25.10.8',
            'this release has been verified on TrueNAS SCALE 25.10.8 only')
    require(json_reply(run,['midclt','call','app.query',json.dumps([['id','=',APP]])]) == [],
            'an existing NAS Control app was found; use the release upgrade instructions')
    tasks = json_reply(run,['midclt','call','initshutdownscript.query'])
    require(isinstance(tasks,list) and not any(isinstance(t,dict) and
            str(t.get('comment') or '').startswith(('UGREEN GT native','UGREEN GT read-only','UGREEN native administration'))
            for t in tasks), 'existing NAS Control startup tasks found; fresh install refused')
    require(not base.is_symlink(), 'installation root is a symlink')
    if base.exists():
        protect(base)
        require(base.is_dir() and (args.resume or not any(base.iterdir())),
                'installation directory is not empty; use --resume for a previously prepared install')
    if args.resume:
        protect(data/'compose.json')
    meta = json_reply(run,[*manager,'inspect',package,'--sha256',pkg_hash])
    image, image_id = meta['image'], meta['image_id']
    images = run(['docker','image','ls','--no-trunc','--format','{{.ID}}',image],capture=True).split()
    require(not images or set(images)=={image_id}, 'release tag already points to another Docker image; no image was replaced')
    display(f'Prepare {meta["version"]} on {pool}. App: {APP}; HTTPS port: {args.port}.')
    display('The apply step installs native startup tasks and may briefly interrupt the TrueNAS management UI.')
    display('Fresh install starts stock-style status LEDs. Fan control stays with firmware.')
    if not confirm('PREPARE',prompt):
        display('Cancelled. Nothing was prepared.')
        return False
    if not images:
        run(['docker','load','-i',bundle/'dashboard-image.tar.gz'])
    identity = run(['docker','image','inspect','--format','{{.Id}} {{.Os}}/{{.Architecture}}',image],capture=True).strip()
    require(identity == image_id + ' linux/amd64', 'loaded dashboard image identity does not match the release')
    base.mkdir(mode=0o700,exist_ok=True)
    protect(base)
    if args.resume:
        preparer = runpy.run_path(str(scripts/'prepare.py'))
        expected = preparer['compose'](data,image,args.host,args.port,native)
        require(json.loads((data/'compose.json').read_text())==expected,
                'prepared Compose does not match the requested address, port, and release')
        config = data/'config'
        protect(config/'tls.crt')
        import ssl
        fp = hashlib.sha256(ssl.PEM_cert_to_DER_cert((config/'tls.crt').read_text())).hexdigest()
        display(f'Reusing the previously prepared Admin credentials. Certificate SHA-256: {fp}')
    else:
        prepared = json_reply(run,['/usr/bin/python3','-I','-B',scripts/'prepare.py',
            '--data',data,'--image',image,'--image-id',image_id,'--host',args.host,
            '--port',args.port,'--native-root',native])
        display(f'Username: {prepared["username"]}\nPortal: {prepared["url"]}\nCertificate SHA-256: {prepared["certificate_sha256"]}')
    request = [package,'--sha256',pkg_hash,'--compose',data/'compose.json']
    plan = json_reply(run,m('plan',*request))
    require(plan.get('action')=='install' and plan.get('led_startup')=='stock status'
            and HEX.fullmatch(plan.get('expected','')), 'unexpected install plan; nothing was applied')
    display(json.dumps(plan,indent=2))
    if not confirm('INSTALL',prompt):
        display('Cancelled before activation. Run the same command with --resume to reuse the prepared files.')
        return False
    run(m('apply',*request,'--expected',plan['expected']))
    display('Installation verified. Open Web UI in TrueNAS Apps and use the Admin password you chose.')
    display('Keep the transaction path above for rollback.')
    return True


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--manifest-sha256',required=True,help='release manifest digest obtained independently')
    subs=parser.add_subparsers(dest='action',required=True)
    install=subs.add_parser('install',help='guided first installation')
    install.add_argument('--pool',required=True);install.add_argument('--host',required=True)
    install.add_argument('--port',type=int,default=38443);install.add_argument('--resume',action='store_true')
    for name in ('status','rollback'):
        sub=subs.add_parser(name)
        sub.add_argument('--native-root',required=True)
        if name=='rollback':sub.add_argument('transaction',type=Path)
    args=parser.parse_args()
    try:
        require(os.geteuid()==0,'run from a root-controlled release directory using sudo')
        require(args.action=='status' or sys.stdin.isatty(),'a terminal is required for private prompts and confirmation')
        bundle=Path(__file__).resolve().parent
        workflow(args,bundle,verify(bundle,args.manifest_sha256))
    except (OSError,ValueError,subprocess.SubprocessError,EOFError,KeyboardInterrupt) as err:
        parser.exit(1, f'Installer stopped: {err}\nIf Apply printed a transaction path, keep it for status or rollback.\n')


if __name__=='__main__':
    main()
