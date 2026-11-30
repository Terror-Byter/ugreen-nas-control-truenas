#!/bin/sh
# Run as root on the DXP4800 GT. Use verified collector and upstream CLI builds.
set -eu
[ "$#" -ge 2 ] && [ "$#" -le 3 ]
mode=${3:-normal}
case "$mode" in normal | --test-interruption | --test-curve | --test-missing-cpu) ;; *) exit 2 ;; esac
[ "$(id -u)" = 0 ]
[ "$(cat /sys/class/dmi/id/product_name)" = 'DXP4800 GT' ]
[ "$(findmnt -n -o FSTYPE -T /run)" = tmpfs ]
pooldir=$(dirname "$(realpath "$1")")
exec 9>/run/ugreen-case-fan-test.lock
flock -n 9
[ ! -e /run/ugreen-nas-control.bios ]
testdir=$(mktemp -d "$pooldir/handback.XXXXXXXX")
statedir=$(mktemp -d /run/ugreen-case-fan.XXXXXXXX)
install -m 0500 "$1" "$testdir/gt-tach"
install -m 0500 "$2" "$testdir/ugreen-nas"
install -m 0400 "$(dirname "$0")/test-case-fan.py" "$statedir/test.py"
set --
case "$mode" in --test-curve | --test-missing-cpu)
    [ ! -e /run/ugreen-nas-control.json ]
    # Bind this configuration only into the test unit's mount namespace.
    cat >"$statedir/fan.cfg" <<'EOF'
fan_control="1"
mode="custom"
cpu_curve="0:80,85:100"
case_curve="0:80,55:100"
EOF
    set -- -p "BindReadOnlyPaths=$statedir:/run/ugreen-native-settings"
    if [ "$mode" = "--test-missing-cpu" ]; then
        for hw in /sys/class/hwmon/hwmon*; do
            if [ "$(cat "$hw/name")" = k10temp ]; then set -- "$@" -p "InaccessiblePaths=$(realpath "$hw")"; fi
        done
    fi
    ;;
esac
status=0
systemd-run --wait --collect --pipe --unit="ugreen-case-fan-${testdir##*.}" \
    -p "WorkingDirectory=$testdir" -p "Environment=GT_TEST_STATE=$statedir" \
    "$@" -p "Environment=GT_TEST_MODE=$mode" -p RuntimeMaxSec=30s -p TimeoutStopSec=12s -p NoNewPrivileges=yes \
    -p ProtectSystem=strict -p ProtectHome=yes -p PrivateNetwork=yes \
    -p CapabilityBoundingSet=CAP_SYS_RAWIO -p DevicePolicy=closed -p 'DeviceAllow=/dev/port rw' \
    -p "ReadWritePaths=/run" \
    -p "ExecStopPost=/bin/sh -ec 'if test -e $statedir/started; then exec ./ugreen-nas fan restore; fi'" /usr/bin/python3 -I -B "$statedir/test.py" || status=$?
if [ "$mode" = "--test-interruption" ]; then [ "$status" = 77 ]; else [ "$status" = 0 ]; fi
"$testdir/gt-tach" --inspect >"$statedir/restored.json"
python3 -I -c 'import json,sys; s=json.load(open(sys.argv[1])); print(s); sys.exit(0 if s["firmware_curve"] == {"fan1": True, "fan3": True} and s["watchdog_armed"] is False else 1)' "$statedir/restored.json"
mv /run/ugreen-nas-control.bios "$statedir/bios.json"
