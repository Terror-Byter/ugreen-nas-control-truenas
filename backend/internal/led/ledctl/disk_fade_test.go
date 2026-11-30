package ledctl

import (
	"slices"
	"testing"
	"time"
)

func TestDiskFadeWritesOnlyColorWhileBlinking(t *testing.T) {
	r := newRig(t, "DXP4800 GT")
	r.chip.set("disk1", [7]string{"blink", "180", "0", "200", "80", "100", "100"})
	r.chip.set("disk2", [7]string{"on", "180", "4", "5", "6", "0", "0"})
	start := time.Unix(100, 0)
	actual := "steady|0 200 80|180"
	fade, ok := newDiskColorFade(actual, "steady|200 100 0|180", start)
	if !ok {
		t.Fatal("expected fade")
	}
	r.c.updateDiskFade("disk1", &actual, &fade, start.Add(diskColorFadeDuration/2))
	if got := r.chip.get("disk1"); got != ([7]string{"blink", "180", "100", "150", "40", "100", "100"}) {
		t.Fatalf("fade touched timing or brightness: %v", got)
	}
	r.c.updateDiskFade("disk1", &actual, &fade, start.Add(diskColorFadeDuration))
	if actual != "steady|200 100 0|180" || fade.target != "" {
		t.Fatalf("not completed: %s, %v", actual, fade)
	}
	if got := r.chip.get("disk2"); got != ([7]string{"on", "180", "4", "5", "6", "0", "0"}) {
		t.Fatalf("fade changed unrelated bay: %v", got)
	}
	if got := r.chip.callList(); !slices.Equal(got, []string{"set disk1 color 100 150 40", "set disk1 color 200 100 0"}) {
		t.Fatalf("expected color-only commands: %v", got)
	}
}

func TestDiskFadeDoesNotDelayPolicyChanges(t *testing.T) {
	start := time.Unix(100, 0)
	from := "steady|0 200 80|180"
	for _, to := range []string{"off", "identify", "breath|200 0 0|180", "steady|200 0 0|90", from} {
		if _, ok := newDiskColorFade(from, to, start); ok {
			t.Errorf("fade should not delay %s", to)
		}
	}
}
