//go:build truenas

package fan

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

const platformFanConfig = "/run/ugreen-native-settings/fan.cfg"
const platformSensorsDir = "/run/ugreen-native-settings/sensors.d"
const platformPowerACRecord = "/run/ugreen-native-settings/power_ac.json"
const platformNotifyCmd = "/usr/bin/logger"

func platformSettingsPath(name string) string {
	return filepath.Join("/run/ugreen-native-settings", name)
}

func platformNotifyArgs(args []string) []string {
	var message []string
	for i := 0; i+1 < len(args); i += 2 {
		if args[i] == "-s" || args[i] == "-d" {
			message = append(message, args[i+1])
		}
	}
	return []string{"-p", "daemon.alert", "-t", "ugreen-nas-control", "--", strings.Join(message, ": ")}
}

const explicitControlOptIn = true
const platformDiskSource = "/run/ugreen-nas-monitor/disks.json"

func platformDisks(path string) []Disk {
	if path != "/var/local/emhttp/disks.ini" {
		return readDisks(path)
	}
	return cachedTrueNASDisks(platformDiskSource, filepath.Join(sysDir, "class", "block"), time.Now().Unix())
}

func cachedTrueNASDisks(path, block string, now int64) []Disk {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var rows []struct {
		Device   string
		Diskseq  uint64
		Observed int64
		Celsius  *int
	}
	if json.Unmarshal(data, &rows) != nil {
		return nil
	}
	var disks []Disk
	for _, row := range rows {
		suffix, ok := strings.CutPrefix(row.Device, "sd")
		if !ok || suffix == "" || strings.Trim(suffix, "abcdefghijklmnopqrstuvwxyz") != "" {
			continue
		}
		if row.Observed > now || row.Observed < now-600 || row.Celsius == nil || *row.Celsius <= 0 || !plausibleTemp(*row.Celsius) {
			continue
		}
		dir := filepath.Join(block, row.Device)
		seq, err := strconv.ParseUint(readString(filepath.Join(dir, "diskseq")), 10, 64)
		if err != nil || seq == 0 || seq != row.Diskseq {
			continue
		}
		disks = append(disks, Disk{Name: row.Device, Device: row.Device, Temp: row.Celsius, HDD: readString(filepath.Join(dir, "queue", "rotational")) == "1"})
	}
	return disks
}

const platformPoolStatus = "/run/ugreen-native-status/status.json"

const platformInputTestDir = "/run/ugreen-input-tests"

func platformHDDInput(path string) []Disk {
	if path != "/var/local/emhttp/disks.ini" {
		return nil
	}
	return cachedHDDInput(platformPoolStatus, filepath.Join(sysDir, "class", "block"), time.Now().Unix())
}

// Read only the existing TrueNAS snapshot. Keep this collection separate from
// the legacy disk sensor list so adding the picker cannot change Auto/failsafe.
func cachedHDDInput(path, block string, now int64) []Disk {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil
	}
	var snapshot struct {
		Schema  int
		Time    int64
		Sources map[string]bool
		Disks   map[string]struct {
			Rotational          bool
			Temperature         *int
			TemperatureObserved int64  `json:"temperature_observed"`
			TemperatureDiskseq  uint64 `json:"temperature_diskseq"`
		}
	}
	if json.Unmarshal(data, &snapshot) != nil || snapshot.Schema != 1 || !snapshot.Sources["disks"] || snapshot.Time > now || snapshot.Time < now-30 {
		return nil
	}
	var result []Disk
	for name, row := range snapshot.Disks {
		suffix, ok := strings.CutPrefix(name, "sd")
		if !ok || suffix == "" || strings.Trim(suffix, "abcdefghijklmnopqrstuvwxyz") != "" ||
			!row.Rotational || row.Temperature == nil || *row.Temperature <= 0 ||
			!plausibleTemp(*row.Temperature) || row.TemperatureObserved > snapshot.Time || row.TemperatureObserved < now-600 {
			continue
		}
		dir := filepath.Join(block, name)
		seq, err := strconv.ParseUint(readString(filepath.Join(dir, "diskseq")), 10, 64)
		if err != nil || seq == 0 || seq != row.TemperatureDiskseq || readString(filepath.Join(dir, "queue", "rotational")) != "1" {
			continue
		}
		result = append(result, Disk{Name: name, Device: name, HDD: true, Temp: row.Temperature})
	}
	return result
}
