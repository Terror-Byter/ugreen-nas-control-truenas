#!/usr/bin/env python3
"""Prepare a new HTTPS configuration and resolved Compose JSON, without starting services."""
import argparse
import getpass
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import ssl
import subprocess
import tempfile
import warnings

m=runpy.run_path(str(Path(__file__).with_name('manager.py')))


APP_NOTES = """# UGREEN NAS Control for TrueNAS

An unofficial port for fan control, front-panel LEDs, and hardware monitoring.
Verified on the UGREEN NASync DXP4800 GT with TrueNAS SCALE 25.10.8.

## Using this app

- Use **Web UI** to open the HTTPS dashboard.
- This container is only the dashboard. Fans and LEDs are managed by separately installed native helpers. Stopping or deleting the dashboard does not stop or remove those helpers.
- The dashboard runs unprivileged as UID/GID 33 with a read-only root filesystem. Keep administrator login enabled; optional Guest View is read-only.
- The watchdog was observed re-arming on reboot and reloading on a feed. Reset after an actual freeze and reliable SATA standby detection are not verified.

## Project and support

- [TrueNAS port and release status](https://github.com/Terror-Byter/ugreen-nas-control-truenas)
- TrueNAS port maintainers: Terror-Byter, Mike (Sproxsie).
- Use the dashboard's **Feedback** page to prepare a report for this port. Nothing is sent automatically.
- [Original project and credits](https://ugreen-nas-control.github.io/ugreen-nas-control/#credits). The original Unraid project does not handle support for the TrueNAS port.
"""

def compose(data,image,host,port,native_root=None):
    native_root = m['BASE'] if native_root is None else native_root
    def bind(source,target,readonly=True,create=False):
        return {'type':'bind','source':str(source),'target':target,'read_only':readonly,'bind':{'create_host_path':create}}
    return {'services':{'monitor':{'image':image,'platform':'linux/amd64','user':'33:33','ports':[f'{port}:8443'],
        'read_only':True,'logging':{'driver':'none'},'cap_drop':['ALL'],'security_opt':['no-new-privileges:true'],
        'tmpfs':['/tmp:mode=1777,nosuid,nodev,noexec'],'restart':'unless-stopped',
        'volumes':[bind(data/'config','/config'),bind(data/'logs','/logs',False),bind(data/'login','/login',False),bind('/sys/class/dmi/id/product_name','/host/sys/class/dmi/id/product_name'),*([bind('/etc/version','/host/etc/version')] if Path('/etc/version').is_file() else []),bind('/run/ugreen-nas-monitor','/host/run/ugreen-nas-monitor',create=True),bind(native_root/'api','/control')]}},
        'x-notes':APP_NOTES,
        'x-portals':[{'name':'Web UI','host':host,'port':port,'scheme':'https','path':'/'}]}


def prepare(data,image,identity,host,port,user,password,native_root=None):
    m['require'](data.is_absolute() and not data.exists() and not data.is_symlink(),'new absolute data directory required')
    m['protected'](data.parent)
    m['require'](re.fullmatch('[A-Za-z0-9_.-]{1,64}',user),'invalid administrator name')
    m['require'](12<=len(password.encode())<=72 and not any(c in password for c in '\r\n\x00'),'password must have 12–72 UTF-8 bytes and no newline/NUL')
    m['require'](1024<=port<=65535,'unprivileged HTTPS port required')
    url_host=host
    try:
        ip=ipaddress.ip_address(host)
        san='IP:'+str(ip)
        if ip.version==6:url_host=f'[{ip}]'
    except ValueError:
        m['require'](re.fullmatch(r'[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?',host),'invalid hostname');san='DNS:'+host
    info=json.loads(subprocess.check_output(['docker','image','inspect',image]))[0]
    m['require'](info['Id']==identity and info['Architecture']=='amd64' and info['Os']=='linux','load the verified Linux/amd64 image first')
    temp=Path(tempfile.mkdtemp(prefix='.https-setup-',dir=data.parent))
    try:
        # Keep the temporary parent private but ensure the mounted children
        # get their intended mode even when the installer runs with umask 077.
        config=temp/'config';config.mkdir();os.chown(config,0,33);config.chmod(0o750)
        logs=temp/'logs';logs.mkdir();os.chown(logs,33,33);logs.chmod(0o750)
        login=temp/'login';login.mkdir();os.chown(login,33,33);login.chmod(0o700)
        subprocess.run(['openssl','req','-x509','-newkey','rsa:3072','-nodes','-days','365','-subj','/CN='+host,'-addext','subjectAltName='+san,'-addext','basicConstraints=critical,CA:FALSE','-keyout',str(config/'tls.key'),'-out',str(config/'tls.crt')],check=True,capture_output=True)
        auth=subprocess.check_output(['docker','run','--rm','-i',image,'htpasswd','-niB',user],input=(password+'\n').encode())
        (config/'managed-login').write_text('1\n')
        managed=login/'users.htpasswd';managed.write_bytes(auth);os.chown(managed,33,33);managed.chmod(0o600)
        for path in config.iterdir():path.chmod(0o640);os.chown(path,0,33)
        certificate=ssl.PEM_cert_to_DER_cert((config/'tls.crt').read_text())
        payload=compose(data,image,host,port,native_root)
        m['atomic'](temp/'compose.json',payload)
        for path in temp.rglob('*'):
            if path.is_file():
                with path.open('rb') as stream:os.fsync(stream.fileno())
        for directory in (config,logs,login,temp):
            fd=os.open(directory,os.O_RDONLY);os.fsync(fd);os.close(fd)
        m['require'](not data.exists(),'data destination appeared during preparation');os.rename(temp,data)
        fd=os.open(data.parent,os.O_RDONLY);os.fsync(fd);os.close(fd)
        return {'compose':str(data/'compose.json'),'certificate_sha256':hashlib.sha256(certificate).hexdigest(),'url':f'https://{url_host}:{port}/','username':user,'services_started':False,'certificate':'self-signed; trust this certificate explicitly or replace with your own matching certificate/key'}
    finally:
        if temp.exists():shutil.rmtree(temp)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--data',type=Path,required=True);p.add_argument('--image',required=True);p.add_argument('--image-id',required=True);p.add_argument('--host',required=True);p.add_argument('--port',type=int,default=38443);p.add_argument('--user',default='Admin',help='administrator username (default: Admin)');p.add_argument('--password-stdin',action='store_true')
    p.add_argument('--native-root',help='protected native installation root below /mnt/<pool>')
    args=p.parse_args();m['require'](os.geteuid()==0,'run as root')
    native_root=m['validate_native_root'](args.native_root) if args.native_root is not None else None
    if args.password_stdin:
        import sys
        password=sys.stdin.readline().rstrip('\n')
    else:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter('error', getpass.GetPassWarning)
                password=getpass.getpass(f'New password for {args.user}: ')
                confirmation=getpass.getpass(f'Confirm password for {args.user}: ')
        except (getpass.GetPassWarning, EOFError):
            p.error('a private terminal prompt is required; for automation use --password-stdin')
        if password != confirmation:
            p.error('passwords do not match; no files were created')
    print(json.dumps(prepare(args.data,args.image,args.image_id,args.host,args.port,args.user,password,native_root),indent=2))

if __name__=='__main__':main()
