//go:build truenas

package ledctl

import "testing"

func TestNativeShutdownJobs(t *testing.T) {
	for _, input := range []string{"4 shutdown.target start waiting", "1 reboot.target start running", "2 poweroff.target start waiting"} {
		if !nativeShutdownJobs(input) {
			t.Fatal(input)
		}
	}
	for _, input := range []string{"", "1 ugreen-native-led.service stop running", "2 shutdown.target stop waiting", "3 multi-user.target start running"} {
		if nativeShutdownJobs(input) {
			t.Fatal(input)
		}
	}
}

func TestNativePowerRestoreSucceedsWithoutAlert(t *testing.T) {
	r := newRig(t, "DXP4800 GT")
	r.config("power_color=\"7 8 9\"\npower_brightness=\"90\"\n")
	if status := r.ctl("power-restore"); status != 0 {
		t.Fatalf("power restored without an alert should exit successfully, got %d", status)
	}
	if got := r.chip.get("power"); got[0] != "on" || got[1] != "90" || got[2] != "7" || got[3] != "8" || got[4] != "9" {
		t.Errorf("saved power level/color not restored: %v", got)
	}
}
