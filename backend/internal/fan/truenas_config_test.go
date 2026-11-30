//go:build truenas

package fan

import (
	"os"
	"path/filepath"
	"testing"
)

func TestTrueNASExplicitControl(t *testing.T) {
	for _, version := range []string{"1", "2"} {
		for _, optIn := range []string{"", "0", "true", "yes", "invalid", "1"} {
			t.Run(version+"/"+optIn, func(t *testing.T) {
				c := configFromValues(map[string]string{
					"cfg_version":    version,
					"mode":           "custom",
					"fan_control":    optIn,
					"cpu_curve":      "40:30,80:100",
					"case_curve":     "40:30,80:100",
					"fan.fan1.curve": "0:100",
				}, true)
				if optIn == "1" {
					if !c.FanControl || c.Mode != "custom" {
						t.Fatalf("explicit opt-in lost: control=%v mode=%s", c.FanControl, c.Mode)
					}
				} else if c.FanControl || c.Mode != "bios" {
					t.Fatalf("control without opt-in: control=%v mode=%s", c.FanControl, c.Mode)
				}
			})
		}
	}
}

func TestTrueNASControlOptInRemovedOnReload(t *testing.T) {
	path := filepath.Join(t.TempDir(), "fan.cfg")
	load := func() Config { return configFromValues(readValues(path), true) }
	if c := load(); c.FanControl || c.Mode != "bios" {
		t.Fatal("missing configuration enabled control")
	}
	if err := os.WriteFile(path, []byte("fan_control=\"1\"\nmode=\"custom\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if !load().FanControl {
		t.Fatal("explicit opt-in did not enable control")
	}
	if err := os.WriteFile(path, []byte("mode=\"custom\"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if c := load(); c.FanControl || c.Mode != "bios" {
		t.Fatal("removing opt-in did not select firmware control")
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if c := load(); c.FanControl || c.Mode != "bios" {
		t.Fatal("deleted configuration enabled control")
	}
}

func TestTrueNASInputTestRuntimeDirectory(t *testing.T) {
	if inputTestDir != "/run/ugreen-input-tests" {
		t.Fatalf("input test directory = %q", inputTestDir)
	}
}
