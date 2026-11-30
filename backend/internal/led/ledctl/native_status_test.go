package ledctl

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestNativeLEDInputs(t *testing.T) {
	path := filepath.Join(t.TempDir(), "status.json")
	c := &Ctl{Env: Env{NativeStatus: path}, Now: func() time.Time { return time.Unix(100, 0) }, cfg: map[string]string{}}
	write := func(data string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(data), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	write(`{"schema":1,"time":90,"sources":{"disks":true,"pools":true,"alerts":true},"disks":{"sda":{"state":"DEGRADED","errors":3,"smart":true,"scanning":true,"rotational":true,"temperature":35,"temperature_observed":90},"sdb":{"state":"ONLINE"}},"scans":[{"action":"RESILVER","percent":25}],"warnings":2,"critical":1}`)
	if !c.nativeDisksLoad() || !isErrorStatus("DEGRADED") {
		t.Fatal("native disk state missing")
	}
	if c.smartNow("sda", "0") != "failed=1 errors=3" {
		t.Fatal(c.smartNow("sda", "0"))
	}
	if !strings.Contains(c.disks["sda"], " 35 ") {
		t.Fatal("cached temperature missing")
	}
	c.cfg["smart_ack_-"] = "failed=1 errors=3"
	if !c.smartBad("sda", "3", "-") {
		t.Fatal("unknown identity reused acknowledgement")
	}
	oldID := strings.Repeat("a", 64)
	newID := strings.Repeat("b", 64)
	c.cfg["smart_ack_"+oldID] = "failed=1 errors=3"
	if c.smartBad("sda", "3", oldID) || !c.smartBad("sda", "3", newID) {
		t.Fatal("replacement inherited acknowledgement")
	}
	c.syncStateLoad()
	if !c.syncForDevice("sda") || c.syncForDevice("sdb") || c.syncSt.action != "resilver" {
		t.Fatal("scan membership lost")
	}
	if c.unreadAlerts() != 3 {
		t.Fatal("alert threshold")
	}
	c.cfg["alert_level"] = "alert"
	if c.unreadAlerts() != 1 {
		t.Fatal("critical threshold")
	}
	for _, timestamp := range []string{"69", "101"} {
		write(`{"schema":1,"time":` + timestamp + `,"warnings":9,"sources":{"disks":true,"alerts":true}}`)
		c.disksLoad()
		c.syncStateLoad()
		if len(c.disks) != 0 || c.syncSt.active || c.unreadAlerts() != 0 {
			t.Fatal("expired/future inputs retained")
		}
	}
	write(`invalid`)
	c.disksLoad()
	if c.native != nil {
		t.Fatal("malformed input accepted")
	}
	c.Env.NativeStatus = ""
	c.syncSt.active = true
	if !c.syncForDevice("sdb") {
		t.Fatal("upstream behavior changed")
	}
}

func TestNativeLEDTemperatureBelongsToPublishedSnapshot(t *testing.T) {
	path := filepath.Join(t.TempDir(), "status.json")
	c := &Ctl{Env: Env{NativeStatus: path}, Now: func() time.Time { return time.Unix(1000, 0) }}
	// sda is newer than its enclosing snapshot, sdb is too old, sdc is fresh,
	// and sdd is exactly at the accepted freshness boundary.
	sample := `{"schema":1,"time":985,"sources":{"disks":true},"disks":{
      "sda":{"temperature":66,"temperature_observed":986},
      "sdb":{"temperature":60,"temperature_observed":399},
      "sdc":{"temperature":42,"temperature_observed":985},
      "sdd":{"temperature":40,"temperature_observed":400}
    }}`
	if err := os.WriteFile(path, []byte(sample), 0o600); err != nil {
		t.Fatal(err)
	}
	c.nativeDisksLoad()
	for name, expected := range map[string]string{"sda": "-", "sdb": "-", "sdc": "42", "sdd": "40"} {
		fields := strings.Fields(c.disks[name])
		if len(fields) < 4 || fields[3] != expected {
			t.Errorf("%s: expected temperature %s in %q", name, expected, c.disks[name])
		}
	}
}
