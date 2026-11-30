//go:build truenas

package ledctl

import "strings"

const platformConfig = "/run/ugreen-native-settings/leds.cfg"

const platformStatusPath = "/run/ugreen-native-status/status.json"

const platformExclusiveSoftwareEffect = true
const platformFadeDiskTemperature = true
const platformPowerRestoreNoopOK = true

const platformAlertLabel = "TrueNAS alert"

// The shutdown transaction is visible before systemd updates the legacy runlevel.
func (c *Ctl) nativeShutdownActive() bool {
	out, status := c.Run.Output("systemctl", "list-jobs", "--no-legend", "--no-pager")
	return status == 0 && nativeShutdownJobs(string(out))
}

func nativeShutdownJobs(output string) bool {
	for _, line := range strings.Split(output, "\n") {
		p := strings.Fields(line)
		if len(p) < 3 || p[2] != "start" {
			continue
		}
		switch p[1] {
		case "shutdown.target", "reboot.target", "poweroff.target", "halt.target", "kexec.target":
			return true
		}
	}
	return false
}
