"""TrueNAS alert-source extension: persistent native faults, stable keys, automatic recovery."""
import json
from pathlib import Path
import subprocess
import time

from middlewared.alert.base import Alert, AlertCategory, AlertClass, AlertLevel, ThreadedAlertSource

ALERT_SETTINGS = Path('/mnt/services/ugreen-native/settings')


class UGREENCoolingAlertClass(AlertClass):
    category = AlertCategory.HARDWARE
    level = AlertLevel.CRITICAL
    title = 'UGREEN cooling requires attention'
    text = '%(message)s'


class UGREENServiceAlertClass(AlertClass):
    category = AlertCategory.HARDWARE
    level = AlertLevel.WARNING
    title = 'UGREEN native service requires attention'
    text = '%(message)s'


def faults(config, states, fan, now):
    """No hardware reads. Disabled services and recovered conditions produce no alert."""
    result = []
    for service, flag in [('control','fan_control'),('mqtt','mqtt_enabled'),('led','native_led_enabled'),('button','panel_power_shutdown')]:
        if config.get(flag) != '1':
            continue
        if states.get(service) != 'active':
            result.append((service == 'control', 'service:'+service, 'Enabled UGREEN '+service+' service is not active. Check its journal and cooling before restarting.'))
    if config.get('fan_control') == '1' and states.get('control') == 'active':
        stamp = fan.get('time')
        if not isinstance(stamp, (int,float)) or not 0 <= now-stamp <= 30:
            result.append((True,'fan:stale','UGREEN fan controller status is missing or stale. Check cooling and the controller journal.'))
        else:
            stalled = fan.get('stalled') or []
            if config.get('stall_notify') == '0' or not isinstance(stalled,list): stalled = []
            for channel in stalled:
                if isinstance(channel,str):
                    result.append((True,'stall:'+channel,'UGREEN fan '+channel+' reports a stall while driven. Check the fan and cable.'))
            if fan.get('unapplied'):
                result.append((True,'fan:rival','UGREEN could not apply emergency cooling because another controller owns the fans. Check cooling now.'))
    return result


class UGREENControlAlertSource(ThreadedAlertSource):
    def check_sync(self):
        # Let POSTINIT services start before assessing opt-ins.
        if float(Path('/proc/uptime').read_text().split()[0]) < 300:
            return []
        path = ALERT_SETTINGS / 'fan.cfg'
        if not path.exists():
            return []
        config = {}
        for line in path.read_text().splitlines():
            key, sep, value = line.partition('=')
            if sep: config[key.strip()] = value.strip().strip('"')
        states = {}
        for service in ('control','mqtt','led','button'):
            result = subprocess.run(['systemctl','is-active','ugreen-native-'+service+'.service'],capture_output=True,text=True,timeout=3)
            states[service] = result.stdout.strip()
        try:
            fan = json.loads(Path('/run/ugreen-nas-control.json').read_text())
            if not isinstance(fan,dict): fan = {}
        except (OSError,ValueError):
            fan = {}
        return [Alert(UGREENCoolingAlertClass if critical else UGREENServiceAlertClass, {'message':message}, key=key)
                for critical,key,message in faults(config,states,fan,time.time())]
