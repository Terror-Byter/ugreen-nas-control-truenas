package fan

import "sort"

// uiConfig shares the daemon's resolved settings with host ports. It deliberately
// excludes MQTT credentials, script contents and all device/controller access.
func uiConfig(c Config) map[string]any {
	ignored := make([]string, 0, len(c.IgnoreDrives))
	for name, enabled := range c.IgnoreDrives {
		if enabled {
			ignored = append(ignored, name)
		}
	}
	sort.Strings(ignored)
	return map[string]any{
		"ok": true, "presets": presets,
		"settings": map[string]any{
			"mode": c.Mode, "cpu_curve": c.CPUCurve.String(), "case_curve": c.CaseCurve.String(),
			"min_pct": c.MinPct, "cpu_crit": c.CPUCrit, "disk_crit": c.DiskCrit,
			"nvme_offset": c.NVMeOffset, "stall_notify": c.StallNotify,
			"fan_control": c.FanControl, "case_follows_cpu": c.CaseFollowsCPU,
			"ignore_drives": ignored, "fan_config": c.View(),
		},
	}
}
