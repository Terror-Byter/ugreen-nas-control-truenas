#!/usr/bin/env python3
"""Package this checkout with already built native binaries and a verified local image identity."""
import argparse
import hashlib
import gzip
import io
import json
from pathlib import Path
import runpy
import tarfile

manager=runpy.run_path(str(Path(__file__).with_name('manager.py')))


def image_identity(path, image):
    with tarfile.open(path,'r:*') as archive:
        def read(name):
            member=archive.getmember(name)
            manager['require'](member.isfile() and 0 <= member.size <= 2*1024*1024,'invalid image metadata entry')
            return archive.extractfile(member).read()
        rows=json.loads(read('manifest.json'))
        matches=[]
        for row in rows:
            tags=row.get('RepoTags')
            # Docker save represents an untagged image with a null tag list.
            if tags is None:continue
            manager['require'](isinstance(tags,list),'image manifest tags must be a list')
            if image in tags:matches.append(row)
        manager['require'](len(matches)==1,'image archive must contain the selected tag exactly once')
        config=read(matches[0]['Config']);value=json.loads(config)
        manager['require'](value.get('architecture')=='amd64' and value.get('os')=='linux','amd64 Linux image required')
        return 'sha256:'+hashlib.sha256(config).hexdigest()

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--native-dir',type=Path,required=True);p.add_argument('--version',required=True)
    p.add_argument('--image',required=True);p.add_argument('--image-id');p.add_argument('--image-archive',type=Path);p.add_argument('--output',type=Path,required=True)
    args=p.parse_args()
    if args.image_archive:
        identity=image_identity(args.image_archive,args.image)
        manager['require'](args.image_id is None or args.image_id==identity,'image identity mismatch')
        args.image_id=identity
    manager['require'](args.image_id is not None,'provide --image-archive or the NAS image configuration ID')
    source=Path(__file__).resolve().parents[1]/'native'
    data={'native/'+n:(args.native_dir/n if n in ('gt-tach','ugreen-nas') else source/n).read_bytes() for n in manager['NATIVE']}
    data.update({'admin/'+n:(source/n).read_bytes() for n in manager['ADMIN']})
    meta={'schema':1,'version':args.version,'model':'DXP4800 GT','truenas':'25.10','image':args.image,'image_id':args.image_id,'files':{n:hashlib.sha256(b).hexdigest() for n,b in data.items()}}
    data['release.json']=json.dumps(meta,sort_keys=True).encode()
    # Fixed member timestamps/ownership; no symlinks, directory entries or checkout secrets.
    with args.output.open('wb') as output, gzip.GzipFile(fileobj=output,mode='wb',filename='',mtime=0) as compressed, tarfile.open(fileobj=compressed,mode='w',format=tarfile.USTAR_FORMAT) as archive:
        for name,content in sorted(data.items()):
            entry=tarfile.TarInfo(name);entry.size=len(content);entry.mode=0o400;archive.addfile(entry,io.BytesIO(content))
    digest=hashlib.sha256(args.output.read_bytes()).hexdigest()
    manager['package'](args.output,digest)
    print(json.dumps({'package':str(args.output.resolve()),'sha256':digest,'version':args.version,'image_id':args.image_id}))

if __name__=='__main__':main()
