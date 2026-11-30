#!/bin/sh
# Run using a TrueNAS Post Init command. Arguments select a root-owned release
# directory on the data pool and the expected digest of its gt-tach binary.
set -eu
[ "$#" = 2 ]
case "$2" in *[!0-9a-f]* | '') exit 2 ;; esac
[ "${#2}" = 64 ]
[ "$(id -u)" = 0 ]
[ "$(cat /sys/class/dmi/id/product_name)" = 'DXP4800 GT' ]
[ "$(findmnt -n -o FSTYPE -T /run)" = tmpfs ]
unit=ugreen-gt-telemetry.service
if systemctl is-active --quiet "$unit"; then exit 0; fi
install -d -m 0755 /run/ugreen-nas-monitor
# Opening existing locks preserves their inode while cooperating tools are running.
(
    umask 077
    touch /run/ug-ec.lock /run/ugreen-nas-control.lock
)
# shellcheck disable=SC2016 # The child shell expands its own positional parameters.
systemd-run --collect --unit="$unit" --description='UGREEN GT hardware telemetry' \
    -p "WorkingDirectory=$1" -p Restart=on-failure -p RestartSec=5s \
    -p NoNewPrivileges=yes -p PrivateNetwork=yes -p ProtectHome=yes \
    -p ProtectSystem=strict -p CapabilityBoundingSet=CAP_SYS_RAWIO \
    -p DevicePolicy=closed -p 'DeviceAllow=/dev/port rw' \
    -p 'ReadWritePaths=/run/ugreen-nas-monitor /run/ugreen-nas-control.lock /run/ug-ec.lock' \
    /bin/sh -ec '
        [ "$(stat -c "%u:%a" .)" = 0:700 ]
        [ ! -L gt-tach ]
        [ "$(stat -c "%u:%a" gt-tach)" = 0:500 ]
        printf "%s  gt-tach\n" "$1" | sha256sum -c -
        while :; do timeout -k 1 8 ./gt-tach --publish; sleep 5; done
    ' sh "$2"
