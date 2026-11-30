package fan

import (
	"context"
	"testing"
)

func TestHDDSourceOffersOneOptionalMaximum(t *testing.T) {
	c := defaultConfig()
	c.IgnoreDrives = map[string]bool{"ignored": true}
	value := func(v int) *int { return &v }
	s := Sensors{CPU: value(50), NVMe: []Temp{{Name: "nvme0", Temp: value(48)}}, HDDInput: []Disk{
		{Name: "a", HDD: true, Temp: value(39)},
		{Name: "b", HDD: true, Temp: value(43)},
		{Name: "ssd", Temp: value(60)},
		{Name: "ignored", HDD: true, Temp: value(70)},
		{Name: "standby", HDD: true, Standby: true, Temp: value(75)},
	}}
	ctx := context.Background()
	r := NewRegistry(nil)
	r.begin(c, s)
	if got, ok := r.Read(ctx, mustSpec(t, "hdd")); !ok || got != 43 {
		t.Fatalf("hottest readable HDD: %v, %v", got, ok)
	}
	if got, ok := r.Read(ctx, mustSpec(t, "max:hdd|nvme")); !ok || got != 48 {
		t.Fatalf("HDD must compose with NVMe without replacing its source: %v, %v", got, ok)
	}
	if _, err := ParseInputSpec("hdd:a"); err == nil {
		t.Fatal("an aggregate HDD source must not allow per-drive selection")
	}
	without := s
	without.HDDInput = nil
	old, oldOK := AutoInput("case", c, without)
	updated, updatedOK := AutoInput("case", c, s)
	if old != updated || oldOK != updatedOK || Decide(c, without).Failsafe != Decide(c, s).Failsafe {
		t.Fatal("existing automatic and emergency control must ignore this opt-in source")
	}
	n := 0
	for _, option := range ListInputs(ctx, r, c, s).Options {
		if option.Kind == "hdd" {
			n++
			if option.Spec != "hdd" || option.Reading == nil || *option.Reading != 43 {
				t.Fatalf("wrong HDD source: %+v", option)
			}
		}
	}
	if n != 1 {
		t.Fatalf("expected one aggregate choice, got %d", n)
	}
	r.begin(c, without)
	if _, ok := r.Read(ctx, mustSpec(t, "hdd")); ok {
		t.Fatal("missing HDD telemetry must use existing missing-input policy")
	}
}
