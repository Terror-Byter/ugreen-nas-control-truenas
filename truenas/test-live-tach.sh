#!/bin/sh
# Start the live GT hardware test for this boot. Run as root on the NAS.
set -eu
if [ "$#" -ne 2 ]; then
    echo "usage: $0 PATH_TO_GT_TACH EXPECTED_SHA256" >&2
    exit 2
fi
[ "$(id -u)" = 0 ]
[ "$(cat /sys/class/dmi/id/product_name)" = 'DXP4800 GT' ]
[ "$(findmnt -n -o FSTYPE -T /run)" = tmpfs ]
case "$2" in *[!0-9a-f]* | '') exit 2 ;; esac
[ "${#2}" -eq 64 ]
unit=ugreen-gt-tach-test
# TrueNAS mounts /run noexec. Only readings and locks belong there.
binary=$(realpath "$1")
if systemctl is-active --quiet "$unit"; then
    echo "$unit is already running"
    exit 0
fi
work=$(mktemp -d "$(dirname "$binary")/live-tach.XXXXXXXX")
cd "$work"
[ "$(stat -c '%u:%a' .)" = 0:700 ]
install -d -o root -g root -m 0755 /run/ugreen-nas-monitor
install -m 0700 "$binary" gt-tach
printf '%s  gt-tach\n' "$2" | sha256sum -c -
# The one-shot also creates the cooperating locks before the restricted unit starts.
timeout 8s ./gt-tach --publish
# shellcheck disable=SC2016 # The child shell expands its own positional parameters.
systemd-run --collect --unit="$unit" \
    -p NoNewPrivileges=yes -p PrivateNetwork=yes -p ProtectHome=yes \
    -p ProtectSystem=strict -p 'CapabilityBoundingSet=CAP_SYS_RAWIO' \
    -p "WorkingDirectory=$work" -p DevicePolicy=closed -p 'DeviceAllow=/dev/port rw' \
    -p 'ReadWritePaths=/run/ugreen-nas-monitor /run/ugreen-nas-control.lock /run/ug-ec.lock' \
    /bin/sh -c '[ "$(stat -c "%u:%a" .)" = 0:700 ] || exit 1
        printf "%s  gt-tach\n" "$1" | sha256sum -c - || exit 1
        while :; do timeout 8s ./gt-tach --publish; sleep 5; done' sh "$2"
