#!/bin/sh
# Start a per-boot timer from a root-owned release directory on the Services pool.
set -eu
[ "$#" = 2 ] && [ "$(id -u)" = 0 ]
[ "$(findmnt -n -o FSTYPE -T /run)" = tmpfs ]
cd "$1"
[ "$(stat -c '%u:%a' .)" = 0:700 ]
[ ! -L disk-temperatures.py ]
[ "$(stat -c '%u:%a' disk-temperatures.py)" = 0:400 ]
printf '%s  disk-temperatures.py\n' "$2" | sha256sum -c -
install -d -m 0755 /run/ugreen-nas-monitor
if systemctl is-active --quiet ugreen-gt-disk-temperatures.timer; then exit 0; fi
systemd-run --unit=ugreen-gt-disk-temperatures --on-active=1s --on-unit-active=60s \
    --timer-property=AccuracySec=1s -p "WorkingDirectory=$(pwd -P)" \
    -p ProtectSystem=strict -p ProtectHome=yes -p PrivateDevices=yes -p NoNewPrivileges=yes \
    -p 'ReadWritePaths=/run/ugreen-nas-monitor' -p TimeoutStartSec=25s \
    /usr/bin/python3 -I -B ./disk-temperatures.py
