#!/usr/bin/python3
"""Publish bounded native LED inputs without opening disks or actuators."""
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import subprocess
import tempfile
import time

temperature_helpers = runpy.run_path(str(Path(__file__).with_name("disk-temperatures.py")))

DEVICE = re.compile(r'(?:sd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)')


def object_rows(value):
    if isinstance(value, list):
        yield from (row for row in value if isinstance(row, dict))


def normalize(disks, pools, alerts, now):
    result = {'schema':1, 'time':now, 'disks':{}, 'scans':[], 'warnings':0, 'critical':0,
              'sources':{'disks':isinstance(disks,list),'pools':isinstance(pools,list),'alerts':isinstance(alerts,list)}}
    for disk in object_rows(disks):
        name = disk.get('name')
        if isinstance(name,str) and DEVICE.fullmatch(name) and not disk.get('expiretime'):
            identifier = disk.get('identifier')
            identity = hashlib.sha256(identifier.encode()).hexdigest() if isinstance(identifier,str) and identifier else ''
            result['disks'][name] = {'identity':identity, 'state':'UNKNOWN','errors':0,'smart':False,'scanning':False,
                                     'rotational':disk.get('type')=='HDD'}
    def leaves(node):
        if isinstance(node, list):
            for child in node: yield from leaves(child)
        elif isinstance(node,dict):
            if node.get('type')=='DISK': yield node
            children = node.get('children')
            if isinstance(children, list):
                yield from leaves(children)
    for pool in object_rows(pools):
        scan = pool.get('scan')
        if not isinstance(scan, dict):
            scan = {}
        scanning = scan.get('state')=='SCANNING' and scan.get('function') in ('SCRUB','RESILVER')
        if scanning:
            pct = scan.get('percentage')
            result['scans'].append({'action':scan['function'],'percent':pct if type(pct) in (int,float) and 0<=pct<=100 else 0})
        topology = pool.get('topology')
        if not isinstance(topology, dict):
            continue
        for group in topology.values():
            for leaf in leaves(group):
                name = leaf.get('disk')
                if not isinstance(name, str) or name not in result['disks']:
                    continue
                disk = result['disks'][name]
                state=leaf.get('status')
                disk['state']=state if state in ('ONLINE','DEGRADED','FAULTED','OFFLINE','UNAVAIL','REMOVED') else 'UNKNOWN'
                stats = leaf.get('stats')
                if not isinstance(stats, dict):
                    stats = {}
                disk['errors']=sum(v for k in ('read_errors','write_errors','checksum_errors') if type(v:=stats.get(k)) is int and v>=0)
                disk['scanning']=scanning
    for alert in object_rows(alerts):
        if alert.get('dismissed'): continue
        level=alert.get('level')
        if level in ('ERROR','CRITICAL','ALERT','EMERGENCY'): result['critical']+=1
        elif level=='WARNING': result['warnings']+=1
        if str(alert.get('klass','')).startswith('SMART') and isinstance(alert.get('args'),dict):
            args=alert['args']
            name=args.get('name') or args.get('device')
            if isinstance(name,str):
                disk=result['disks'].get(name.removeprefix('/dev/'))
                if disk is not None: disk['smart']=True
    return result


def query(method, *args):
    try:
        result=subprocess.run(['midclt','call',method,*[json.dumps(arg) for arg in args]],capture_output=True,check=True,timeout=8)
        value=json.loads(result.stdout)
        return value if isinstance(value,list) else None
    except (OSError,ValueError,subprocess.SubprocessError):
        return None


def passive_temperatures(now):
    # Reuse the existing reporting-cache reader and disk-generation check.
    devices = temperature_helpers['sata_devices']()
    if not devices: return {}
    # Short reports can collapse to a single zero-filled bucket even when
    # the same reporting cache has usable samples in its wider view.
    graphs = query('reporting.netdata_graph', 'disktemp', {'start':now-temperature_helpers['REPORT_LOOKBACK_SECONDS'],'end':now})
    after = temperature_helpers['sata_devices']()
    return temperature_helpers['latest_per_device'](graphs, devices, after, now)


def merge_temperatures(previous, fresh, current, now):
    # A temporary reporting outage or omitted series must not blank a still
    # valid reading. Keep its original timestamp; never resurrect stale data
    # or a reading from a drive that was removed or replaced.
    readings = {}
    max_age = temperature_helpers['MAX_SAMPLE_AGE_SECONDS']
    for snapshot in (previous, fresh):
        for name, reading in snapshot.items():
            at = reading['observed']
            if current.get(name) != reading['diskseq'] or not 0 <= now-at <= max_age:
                continue
            if name not in readings or at >= readings[name]['observed']:
                readings[name] = reading
    return readings


def add_temperatures(value, readings):
    current = temperature_helpers['sata_devices']()
    for name, reading in readings.items():
        if name in value['disks'] and current.get(name) == reading['diskseq'] and 0 <= value['time']-reading['observed'] <= temperature_helpers['MAX_SAMPLE_AGE_SECONDS']:
            value['disks'][name]['temperature'] = reading['celsius']
            value['disks'][name]['temperature_observed'] = reading['observed']
            value['disks'][name]['temperature_diskseq'] = reading['diskseq']


def sample():
    # Stamp the beginning: slow or failed middleware must not refresh old inputs.
    now=int(time.time())
    return normalize(query('disk.query'),query('pool.query'),query('alert.list'),now)


def publish(directory, value):
    with tempfile.NamedTemporaryFile(mode='w',dir=directory,delete=False) as f:
        path=Path(f.name)
        try:
            json.dump(value,f,allow_nan=False);f.flush();os.fchmod(f.fileno(),0o644)
            os.replace(path,directory/'status.json')
        finally:path.unlink(missing_ok=True)


def main():
    directory=Path('/run/ugreen-native-status');directory.mkdir(mode=0o755,exist_ok=True)
    readings = {}; next_temperature = 0
    while True:
        value = sample()
        if time.time() >= next_temperature:
            fresh = passive_temperatures(int(time.time()))
            refresh_time = time.time()
            readings = merge_temperatures(readings, fresh, temperature_helpers['sata_devices'](), int(refresh_time))
            next_temperature = refresh_time + 60
        add_temperatures(value, readings)
        publish(directory,value)
        time.sleep(10)


if __name__=='__main__':main()
