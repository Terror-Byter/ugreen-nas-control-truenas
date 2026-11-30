#!/bin/sh
# Start the passive snapshot publisher for this boot, from a protected release on Services.
set -eu
[ "$#" = 4 ] || [ "$#" = 5 ]
settings=${5:-}
[ "$(id -u)" = 0 ]
[ "$(cat /sys/class/dmi/id/product_name)" = 'DXP4800 GT' ]
[ "$(findmnt -n -o FSTYPE -T /run)" = tmpfs ]
cd "$1"
[ "$(stat -c '%u:%a' .)" = 0:700 ]
for f in read-inventory.py ugreen-nas passive_history.py; do
    [ ! -L "$f" ]
    [ -f "$f" ]
    [ "$(stat -c %u "$f")" = 0 ]
    [ -z "$(find "$f" -perm /022 -print)" ]
done
printf '%s  read-inventory.py\n%s  ugreen-nas\n%s  passive_history.py\n' "$2" "$3" "$4" | sha256sum -c -
install -d -m 0755 /run/ugreen-nas-monitor
if systemctl is-active --quiet ugreen-gt-inventory.timer; then exit 0; fi
set --
if [ -n "$settings" ]; then
    case "$settings" in *[!a-zA-Z0-9_./-]*) exit 2 ;; esac
    [ "$(realpath -e "$settings")" = "$settings" ]
    [ "$(stat -c '%u:%a' "$settings")" = 0:700 ]
    parent=$settings
    while :; do
        [ "$(stat -c %u "$parent")" = 0 ]
        [ -z "$(find "$parent" -maxdepth 0 -perm /022 -print)" ]
        [ "$parent" != / ] || break
        parent=$(dirname "$parent")
    done
    set -- -p "BindReadOnlyPaths=$settings:/run/ugreen-native-settings"
fi
systemd-run "$@" --unit=ugreen-gt-inventory --on-active=1s --on-unit-active=10s \
    --timer-property=AccuracySec=1s -p "WorkingDirectory=$(pwd -P)" \
    -p ProtectSystem=strict -p ProtectHome=yes -p PrivateDevices=yes -p NoNewPrivileges=yes \
    -p 'ReadWritePaths=/run/ugreen-nas-monitor' -p TimeoutStartSec=60s \
    /usr/bin/python3 -I -B ./read-inventory.py ./ugreen-nas
