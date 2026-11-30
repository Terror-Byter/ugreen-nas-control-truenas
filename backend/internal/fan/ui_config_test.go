package fan

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestUIConfigUsesResolvedConfigWithoutCredentials(t *testing.T) {
	c := configFromValues(map[string]string{"mode": "custom", "min_pct": "37", "cpu_curve": "40:20,80:100", "cfg_version": "2", "cpu_min_run": "42", "ignore_drives": "sdb,sda", "mqtt_pass": "secret"}, false)
	got := uiConfig(c)
	settings := got["settings"].(map[string]any)
	if settings["min_pct"] != 37 || settings["fan_config"].(ConfigView).CPU.MinRun != 42 {
		t.Fatal(settings)
	}
	encoded, err := json.Marshal(got)
	if err != nil || strings.Contains(string(encoded), "secret") || strings.Contains(string(encoded), "mqtt") {
		t.Fatal(string(encoded), err)
	}
	if got["presets"] == nil {
		t.Fatal("missing native presets")
	}
}
