#!/bin/sh
# Run only from a verified, root-controlled release directory.
set -eu
here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
exec /usr/bin/python3 -I -B "$here/terminal.py" "$@"
