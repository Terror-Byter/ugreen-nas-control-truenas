//go:build truenas

package panel

import (
	"slices"
	"testing"
)

func TestTrueNASPowerAdapter(t *testing.T) {
	if !slices.Equal(ShutdownCommand, []string{"/bin/midclt", "call", "system.shutdown", "UGREEN front power button held"}) {
		t.Fatalf("shutdown command: %q", ShutdownCommand)
	}
	if args := platformNotifyArgs("--subject", "$(literal)"); !slices.Equal(args, []string{"-p", "daemon.warning", "-t", "ugreen-nas-control", "--", "--subject: $(literal)"}) {
		t.Fatalf("notification arguments: %q", args)
	}
}
