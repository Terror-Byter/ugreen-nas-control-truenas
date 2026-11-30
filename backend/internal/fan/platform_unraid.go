//go:build !truenas

package fan

import "path/filepath"

const platformFanConfig = "/boot/config/plugins/ugreen-nas-control/fan.cfg"
const explicitControlOptIn = false

func platformDisks(path string) []Disk { return readDisks(path) }

const platformSensorsDir = "/boot/config/plugins/ugreen-nas-control/sensors.d"
const platformPowerACRecord = "/boot/config/plugins/ugreen-nas-control/power_ac.json"
const platformNotifyCmd = "/usr/local/emhttp/webGui/scripts/notify"

func platformSettingsPath(name string) string   { return filepath.Join(filepath.Dir(configPath), name) }
func platformNotifyArgs(args []string) []string { return args }

const platformPoolStatus = ""

const platformInputTestDir = "/var/run"

func platformHDDInput(_ string) []Disk { return nil }
