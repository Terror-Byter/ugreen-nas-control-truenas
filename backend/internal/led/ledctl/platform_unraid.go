//go:build !truenas

package ledctl

const platformConfig = "/boot/config/plugins/ugreen-nas-control/leds.cfg"

const platformStatusPath = ""

const platformExclusiveSoftwareEffect = false
const platformFadeDiskTemperature = false
const platformPowerRestoreNoopOK = false

const platformAlertLabel = "Unraid alert"

func (c *Ctl) nativeShutdownActive() bool { return false }
