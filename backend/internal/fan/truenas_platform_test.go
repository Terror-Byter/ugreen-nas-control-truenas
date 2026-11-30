//go:build truenas

package fan

import (
	"reflect"
	"testing"
)

func TestTrueNASSettingsAndNotifications(t *testing.T) {
	for name, path := range map[string]string{
		"fan_rpm.json":  calibPath,
		"fan_map.json":  fanMapPath,
		"power_ac.json": powerACRecordPath,
		"sensors.d":     sensorsDir,
	} {
		if want := "/run/ugreen-native-settings/" + name; path != want {
			t.Errorf("%s: got %q, want %q", name, path, want)
		}
	}
	if platformNotifyCmd != "/usr/bin/logger" {
		t.Fatal("native notifications must use the local system log")
	}
	args := platformNotifyArgs([]string{"-e", "UGREEN NAS Control", "-s", "--fan stopped", "-d", "Check fan1; $(false)", "-i", "alert"})
	want := []string{"-p", "daemon.alert", "-t", "ugreen-nas-control", "--", "--fan stopped: Check fan1; $(false)"}
	if !reflect.DeepEqual(args, want) {
		t.Fatalf("notification arguments: %#v", args)
	}
}
