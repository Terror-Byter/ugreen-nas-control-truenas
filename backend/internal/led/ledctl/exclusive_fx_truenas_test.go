//go:build truenas

package ledctl

import "testing"

func TestSoftwareEffectApplyKeepsOnlyTargetSteady(t *testing.T) {
	r := newRig(t, "DXP4800 GT")
	config := "fx_leds=\"power\"\npower_effect=\"blink\"\nnetdev_effect=\"breath\"\ndisk1_brightness=\"0\"\n"
	for _, effect := range []string{"rainbow", "temperature"} {
		r.config(config + "fx_name=\"\"\n")
		r.ctl("apply")
		if got := r.chip.get("power")[0]; got != "blink" {
			t.Fatalf("Blink without software effect: %s", got)
		}
		r.config(config + "fx_name=\"" + effect + "\"\n")
		r.ctl("apply")
		if got := r.chip.get("power")[0]; got != "on" {
			t.Fatalf("%s must be steady: %s", effect, got)
		}
		if got := r.chip.get("netdev")[0]; got != "breath" {
			t.Fatalf("%s must not change another LED: %s", effect, got)
		}
		if got := r.chip.get("disk1")[0]; got != "off" {
			t.Fatalf("%s must not illuminate a dark unrelated LED: %s", effect, got)
		}
	}
}
