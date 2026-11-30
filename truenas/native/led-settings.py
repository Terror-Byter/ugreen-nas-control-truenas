"""Bounded upstream LED configuration values; no command or filesystem fields."""
import re

STATIC = set('mode standby_mode standby_level disk_color_mode disk_error_color alert_enabled alert_level alert_color sync_enabled sync_color smart_enabled smart_color error_enabled activity_enabled shutdown_blink shutdown_color shutdown_effect night_enabled night_action night_start night_end night_brightness netdev_status netdev_speed_enabled fx_name fx_leds fx_speed fx_reverse fx_idle'.split())


def validate(values):
    if not isinstance(values, dict) or not values or len(values) > 200:
        raise ValueError('provide up to 200 LED settings')
    for key, value in values.items():
        known = key in STATIC or re.fullmatch(r'(power|netdev2?|disk[1-9][0-9]?)_(color|brightness|effect|on|off)|netdev_speed_(10|100|1000|2500|5000|10000)|bay[0-9]+_serial|smart_ack_[A-Za-z0-9_.-]+', key)
        if not known or not isinstance(value, str) or len(value) > 512 or any(c in value for c in '\r\n"\x00'):
            raise ValueError('invalid LED setting')
        # Empty upstream values mean use the default (or leave manual state alone).
        if value == '':
            continue
        choices = {'shutdown_effect':('blink','breath'), 'standby_mode':('normal','dim','off','pulse'), 'disk_color_mode':('own','temperature'),
                   'night_action':('dim','off'),'netdev_status':('activity','link','manual'),
                   'alert_level':('warning','alert'),'fx_name':('','rainbow','temperature')}
        if key in choices and value not in choices[key]: raise ValueError('invalid LED option')
        if re.fullmatch(r'(power|netdev2?|disk[1-9][0-9]?)_effect',key) and value not in ('none','blink','breath'):
            raise ValueError('invalid LED effect')
        if key.endswith('_color') or re.fullmatch(r'netdev_speed_[0-9]+',key):
            parts=value.split()
            if len(parts)!=3 or not all(re.fullmatch(r'[0-9]{1,3}',p) and int(p)<=255 for p in parts):
                raise ValueError('LED colors require three RGB values 0–255')
        if re.fullmatch(r'(power|netdev2?|disk[1-9][0-9]?)_(on|off)',key):
            if not re.fullmatch(r'[0-9]{1,5}',value) or int(value)>65535: raise ValueError('invalid effect duration')
        if key in ('fx_speed','standby_level'):
            if not value.isdecimal() or not 0<=int(value)<=(4 if key=='fx_speed' else 100): raise ValueError('invalid LED level')
        if key=='fx_leds' and not re.fullmatch(r'(power|netdev2?|disk[1-9][0-9]?)(,(power|netdev2?|disk[1-9][0-9]?))*',value):
            raise ValueError('invalid effect LED list')
        if key == 'mode' and value not in ('manual', 'status'):
            raise ValueError('LED mode must be manual or status')
        if key in ('night_start','night_end') and not re.fullmatch(r'(?:[01][0-9]|2[0-3]):[0-5][0-9]', value):
            raise ValueError('LED schedule time must be HH:MM')
        if key.endswith('_brightness') and (not value.isdecimal() or not 0 <= int(value) <= 255):
            raise ValueError('LED brightness must be 0–255')
        if key.endswith('_enabled') or key in ('shutdown_blink','fx_reverse','fx_idle'):
            if value not in ('0','1'):
                raise ValueError('LED switches require 0 or 1')
    # Upstream status mode owns disk LEDs and the automatic network LED.
    if values.get('mode') == 'status' and values.get('fx_name'):
        reserved = {'disk'+str(i) for i in range(1,100)}
        if values.get('netdev_status') != 'manual': reserved.update(('netdev','netdev2'))
        if reserved.intersection(values.get('fx_leds','power').split(',')):
            raise ValueError('effect overlaps LEDs owned by status mode')
    return values
