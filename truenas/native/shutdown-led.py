"""Stop competing LED workers, then invoke upstream signaling only during host shutdown."""
import hashlib
from pathlib import Path
import subprocess
import sys


def shutting_down(output):
    return any(len(parts := line.split()) >= 3 and parts[1] in ('shutdown.target','reboot.target','poweroff.target','halt.target','kexec.target') and parts[2] == 'start'
               for line in output.splitlines())


def run(binary, digest):
    jobs = subprocess.check_output(['systemctl','list-jobs','--no-legend','--no-pager'],text=True,timeout=5)
    if not shutting_down(jobs): return
    directory = Path('/run/ugreen-native-settings')
    def value(name, key, default):
        path = directory / name
        if not path.exists():
            return default
        values = {k.strip(): v.strip().strip('"') for line in path.read_text().splitlines()
                  for k, sep, v in [line.partition('=')] if sep}
        return values.get(key, default)
    # Keep an existing shutdown effect saved, but do not override the last
    # panel state unless the administrator expressly permits that override.
    if value('fan.cfg', 'preserve_led_shutdown', '1') != '0': return
    if value('leds.cfg', 'shutdown_blink', '0') != '1': return
    if hashlib.sha256(binary.read_bytes()).hexdigest() != digest:
        raise ValueError('shutdown LED executable digest mismatch')
    subprocess.run([str(binary),'led-ctl','shutdown'],check=True,timeout=20)


if __name__ == '__main__': run(Path(sys.argv[1]),sys.argv[2])
