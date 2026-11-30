#!/bin/sh
# Start an independent native LED reader for the DXP4800 GT.
set -eu
[ "$#" = 2 ]
[ "$(cat /sys/class/dmi/id/product_name)" = 'DXP4800 GT' ]
[ "$(findmnt -n -o FSTYPE -T /run)" = tmpfs ]
unit=ugreen-gt-panel.service
if systemctl is-active --quiet "$unit"; then exit 0; fi
modprobe i2c-dev
set -- "$1" "$2" /sys/devices/platform/AMDI0010:00/i2c-*
[ "$#" = 3 ]
device=/dev/${3##*/}
[ -c "$device" ]
install -d -m 0755 /run/ugreen-nas-monitor
(
    umask 077
    touch /run/ugreen-led-i2c.lock
)
# shellcheck disable=SC2016 # The child shell expands its own positional parameters.
systemd-run --collect --unit="$unit" --description='UGREEN GT panel telemetry' \
    -p "WorkingDirectory=$1" -p Restart=on-failure -p RestartSec=5s \
    -p NoNewPrivileges=yes -p PrivateNetwork=yes -p ProtectHome=yes \
    -p ProtectSystem=strict -p 'CapabilityBoundingSet=' -p DevicePolicy=closed \
    -p "DeviceAllow=$device rw" -p 'ReadWritePaths=/run/ugreen-nas-monitor /run/ugreen-led-i2c.lock' \
    /bin/sh -ec '
        [ "$(stat -c "%u:%a" .)" = 0:700 ]
        [ ! -L panel.py ]
        [ "$(stat -c "%u:%a" panel.py)" = 0:400 ]
        printf "%s  panel.py\n" "$1" | sha256sum -c -
        while :; do
            flock -w 2 /run/ugreen-led-i2c.lock timeout -k 1 8 python3 -I -B panel.py --publish
            sleep 5
        done
    ' sh "$2"
