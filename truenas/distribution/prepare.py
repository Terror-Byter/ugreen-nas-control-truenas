#!/usr/bin/env python3
"""Prepare a private, digest-pinned static HTTPS distribution service; never deploy it."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import subprocess

IMAGE='nginx@sha256:caf4e1e032a20f9c3c5e28fc7f25ffd768ad8677b4975c54193075997b3a97e3'
d=runpy.run_path(str(Path(__file__).resolve().parents[1]/'release/distribution.py'))

def prepare(bundle,output,trust,identity,token_file,certificate,key,address,port):
    d['require'](output.is_absolute() and not output.exists() and output.parent.is_dir(),'new absolute output directory required')
    ip=ipaddress.ip_address(address)
    d['require'](ip.version==4 and not ip.is_unspecified and (ip.is_private or ip in ipaddress.ip_network('100.64.0.0/10')),'explicit private IPv4 bind address required')
    d['require'](1024<=port<=65535,'unprivileged HTTPS port required')
    token=d['bearer_token'](token_file)
    d['require'](re.fullmatch('[A-Za-z0-9_-]{32,256}',token),'hosting token requires 32–256 URL-safe alphanumeric/underscore/hyphen characters')
    value,manifest=d['verify'](bundle,trust,identity)
    for path in (certificate,key):d['regular'](path,1024*1024)
    subprocess.run(['openssl','x509','-in',str(certificate),'-checkip',address,'-checkend','0','-noout'],check=True,capture_output=True)
    output.mkdir(mode=0o700)
    try:
        private=output/'private';private.mkdir(mode=0o700)
        public=output/'public';public.mkdir(mode=0o755)
        release=public/('sequence-'+str(value['sequence']));release.mkdir(mode=0o755)
        for source in bundle.iterdir():shutil.copyfile(source,release/source.name);(release/source.name).chmod(0o444)
        # Authenticate the exact published copy before opening any listener.
        d['verify'](release,trust,identity)
        shutil.copyfile(certificate,private/'tls.crt');shutil.copyfile(key,private/'tls.key')
        (private/'bearer.conf').write_text('"~^Bearer '+token+'$" 1;\n')
        for path in private.iterdir():path.chmod(0o400)
        config='''worker_processes 1;
pid /tmp/nginx.pid;
error_log /dev/stderr crit;
events { worker_connections 128; }
http {
  access_log off;
  server_tokens off;
  client_body_temp_path /tmp/client;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  uwsgi_temp_path /tmp/uwsgi;
  scgi_temp_path /tmp/scgi;
  map $http_authorization $authorized { default 0; include /secrets/bearer.conf; }
  server {
    listen 8443 ssl;
    ssl_certificate /secrets/tls.crt;
    ssl_certificate_key /secrets/tls.key;
    ssl_protocols TLSv1.2 TLSv1.3;
    root /releases;
    autoindex off;
    if ($authorized = 0) { return 401; }
    if ($request_method !~ ^(GET|HEAD)$) { return 405; }
    location ~ ^/sequence-[0-9]+/(manifest\\.json(\\.sig)?|native\\.tar\\.gz|image\\.tar\\.gz|source\\.tar\\.gz|LICENSE|OPERATOR-GUIDE\\.md|RELEASE\\.md|manager\\.py|maintenance\\.py|prepare\\.py|lifecycle\\.py|distribution\\.py|pack\\.py)$ {
      default_type application/octet-stream;
      add_header Cache-Control "private, no-store" always;
      add_header X-Content-Type-Options nosniff always;
      try_files $uri =404;
    }
    location / { return 404; }
  }
}
'''
        (output/'nginx.conf').write_text(config);(output/'nginx.conf').chmod(0o444)
        service={'image':IMAGE,'user':str(os.geteuid())+':'+str(os.getegid()),'entrypoint':['nginx'],'command':['-g','daemon off;'],'restart':'unless-stopped','read_only':True,'cap_drop':['ALL'],'cap_add':['SETUID','SETGID','CHOWN'],'security_opt':['no-new-privileges:true'],'pids_limit':64,'mem_limit':'128m','tmpfs':['/tmp:rw,nosuid,nodev,noexec,size=32m,mode=1777'],'ports':[{'target':8443,'published':port,'host_ip':address,'protocol':'tcp'}],'volumes':[{'type':'bind','source':str(output/'nginx.conf'),'target':'/etc/nginx/nginx.conf','read_only':True},{'type':'bind','source':str(private),'target':'/secrets','read_only':True},{'type':'bind','source':str(public),'target':'/releases','read_only':True}]}
        (output/'compose.json').write_text(json.dumps({'services':{'distribution':service}},indent=2))
        result={'url':f'https://{address}:{port}/sequence-{value["sequence"]}/','image':IMAGE,'manifest_sha256':manifest,'sequence':value['sequence'],'deployed':False}
        (output/'receipt.json').write_text(json.dumps(result,indent=2));return result
    except BaseException:
        shutil.rmtree(output);raise

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    for name in ('bundle','output','trust','token-file','certificate','key'):p.add_argument('--'+name,type=Path,required=True)
    p.add_argument('--identity',required=True);p.add_argument('--address',required=True);p.add_argument('--port',type=int,default=38444)
    a=p.parse_args();print(json.dumps(prepare(a.bundle,a.output,a.trust,a.identity,a.token_file,a.certificate,a.key,a.address,a.port),indent=2))
