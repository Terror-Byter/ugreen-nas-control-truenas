package ledctl

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"strings"
)

type nativeLEDDisk struct {
	Identity            string `json:"identity"`
	Temperature         *int   `json:"temperature"`
	TemperatureObserved int64  `json:"temperature_observed"`
	State               string `json:"state"`
	Errors              uint64 `json:"errors"`
	Smart               bool   `json:"smart"`
	Scanning            bool   `json:"scanning"`
	Rotational          bool   `json:"rotational"`
}
type nativeLEDStatus struct {
	Schema int                      `json:"schema"`
	Time   int64                    `json:"time"`
	Disks  map[string]nativeLEDDisk `json:"disks"`
	Scans  []struct {
		Action  string  `json:"action"`
		Percent float64 `json:"percent"`
	} `json:"scans"`
	Warnings int             `json:"warnings"`
	Critical int             `json:"critical"`
	Sources  map[string]bool `json:"sources"`
}

var nativeIdentity = regexp.MustCompile(`^[a-f0-9]{64}$`)

var nativeDevice = regexp.MustCompile(`^(sd[a-z]+|nvme[0-9]+n[0-9]+|mmcblk[0-9]+)$`)

func (c *Ctl) nativeLoad() *nativeLEDStatus {
	data, err := os.ReadFile(c.Env.NativeStatus)
	if err != nil || len(data) > 1<<20 {
		return nil
	}
	var value nativeLEDStatus
	if json.Unmarshal(data, &value) != nil || value.Schema != 1 {
		return nil
	}
	age := c.Now().Unix() - value.Time
	if age < 0 || age > 30 {
		return nil
	}
	return &value
}
func (c *Ctl) nativeDisksLoad() bool {
	if c.Env.NativeStatus == "" {
		return false
	}
	c.native = c.nativeLoad()
	c.disks = map[string]string{}
	c.standby = map[string]bool{}
	if c.native == nil || !c.native.Sources["disks"] {
		return true
	}
	now := c.Now().Unix()
	for name, disk := range c.native.Disks {
		if !nativeDevice.MatchString(name) {
			continue
		}
		state := disk.State
		switch state {
		case "ONLINE", "DEGRADED", "FAULTED", "OFFLINE", "UNAVAIL", "REMOVED":
		default:
			state = "UNKNOWN"
		}
		rot := "0"
		if disk.Rotational {
			rot = "1"
		}
		// Only passively cached temperatures, bound to disk generation by publisher.
		temperature := "-"
		at := disk.TemperatureObserved
		if disk.Temperature != nil && *disk.Temperature > 0 && *disk.Temperature <= 125 &&
			at > 0 && at <= c.native.Time && at <= now && at >= now-600 {
			temperature = fmt.Sprint(*disk.Temperature)
		}
		identity := "-"
		if nativeIdentity.MatchString(disk.Identity) {
			identity = disk.Identity
		}
		c.disks[name] = fmt.Sprintf("%s %s 0 %s %d %s - - %s", name, state, temperature, disk.Errors, rot, identity)
	}
	return true
}
func (c *Ctl) nativeSyncLoad() bool {
	if c.Env.NativeStatus == "" {
		return false
	}
	c.native = c.nativeLoad()
	c.syncSt = syncState{}
	if c.native == nil || !c.native.Sources["pools"] {
		return true
	}
	for _, scan := range c.native.Scans {
		if (scan.Action == "SCRUB" || scan.Action == "RESILVER") && scan.Percent >= 0 && scan.Percent <= 100 {
			c.syncSt = syncState{active: true, action: strings.ToLower(scan.Action), percent: int64(scan.Percent)}
			break
		}
	}
	return true
}
func (c *Ctl) syncForDevice(device string) bool {
	if c.Env.NativeStatus == "" {
		return c.syncSt.active
	}
	return c.native != nil && c.native.Sources["pools"] && c.native.Disks[device].Scanning
}
func (c *Ctl) nativeSmart(device string) string {
	if c.native == nil {
		return ""
	}
	disk := c.native.Disks[device]
	failed := 0
	if c.native.Sources["alerts"] && disk.Smart {
		failed = 1
	}
	return fmt.Sprintf("failed=%d errors=%d", failed, disk.Errors)
}
func (c *Ctl) nativeAlerts() int {
	value := c.nativeLoad()
	if value == nil || !value.Sources["alerts"] {
		return 0
	}
	count := max(0, value.Critical)
	if c.get("alert_level", "warning") == "warning" {
		count += max(0, value.Warnings)
	}
	return count
}
