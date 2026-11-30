//go:build truenas

package mqtt

import (
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"
)

func TestNativePublisherPreservesOptIns(t *testing.T) {
	c := platformConfig(Config{Enabled: true, Host: "broker", Control: true, ControlUpdates: true, ControlContainers: true})
	if !c.Enabled || c.Host != "broker" || !c.Control || !c.ControlUpdates || !c.ControlContainers {
		t.Fatalf("native policy: %+v", c)
	}
}

func TestNativeCommandsUseMiddlewareAndKeepGuards(t *testing.T) {
	updates := []Update{{Kind: "plugin", Name: "catalog-app"}, {Kind: "container", Name: "custom-app"}}
	for _, tc := range []struct {
		cmd  command
		cfg  Config
		want []string
	}{
		{command{Cmd: "reboot"}, Config{Control: true}, []string{"/bin/midclt", "call", "system.reboot", "UGREEN NAS Control MQTT request"}},
		{command{Cmd: "shutdown"}, Config{Control: true}, []string{"/bin/midclt", "call", "system.shutdown", "UGREEN NAS Control MQTT request"}},
		{command{Cmd: "update", Target: "plugin", Name: "catalog-app"}, Config{ControlUpdates: true}, []string{"/bin/midclt", "call", "--job", "app.upgrade", "catalog-app"}},
		{command{Cmd: "update", Target: "app", Name: "custom-app"}, Config{ControlContainers: true}, []string{"/bin/midclt", "call", "--job", "app.pull_images", "custom-app"}},
		{command{Cmd: "update", Target: "containers"}, Config{ControlContainers: true}, []string{"/bin/midclt", "call", "--job", "app.pull_images", "custom-app"}},
	} {
		t.Run(tc.cmd.Cmd+"/"+tc.cmd.Target, func(t *testing.T) {
			c := &commander{cfg: tc.cfg, updates: func() []Update { return updates }}
			jobs, bad := c.nativeJobs(tc.cmd)
			if bad != "" || len(jobs) != 1 || !reflect.DeepEqual(jobs[0].prog, tc.want) {
				t.Fatalf("jobs=%+v error=%q", jobs, bad)
			}
			c.cfg = Config{}
			if _, bad = c.nativeJobs(tc.cmd); bad == "" {
				t.Fatal("missing opt-in accepted")
			}
		})
	}
	var ran [][]string
	var reports []cmdResult
	c := &commander{cfg: Config{Control: true, ControlUpdates: true, ControlContainers: true}, updates: func() []Update { return updates },
		run: func(name string, args ...string) error {
			ran = append(ran, append([]string{name}, args...))
			return errors.New("fixture middleware failure")
		},
		report: func(result cmdResult) { reports = append(reports, result) }}
	platformCommander(c)
	now := time.Now()
	payload := func(cmd command) []byte {
		b, err := json.Marshal(cmd)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	for _, cmd := range []command{
		{Cmd: "reboot", TS: 0, Nonce: "expired"},
		{Cmd: "reboot", TS: now.Unix()},
		{Cmd: "update", Target: "app", Name: ";shutdown", TS: now.Unix(), Nonce: "invalid"},
		{Cmd: "update", Target: "app", Name: "missing", TS: now.Unix(), Nonce: "missing"},
	} {
		if result, after := c.handle(payload(cmd), now); result.OK || after != nil {
			t.Fatal("invalid command accepted")
		}
	}
	raw := payload(command{Cmd: "reboot", TS: now.Unix(), Nonce: "once"})
	result, after := c.handle(raw, now)
	if !result.OK || after == nil || len(ran) != 0 {
		t.Fatal("command must wait for acknowledgement")
	}
	after()
	if len(ran) != 1 || !reports[len(reports)-1].Done || reports[len(reports)-1].OK {
		t.Fatal("middleware failure was not reported")
	}
	if result, after = c.handle(raw, now.Add(time.Second)); result.OK || after != nil {
		t.Fatal("replay accepted")
	}
}

func TestNativeAppUpdateProjection(t *testing.T) {
	updates := nativeAppUpdates([]nativeApp{
		{Name: "catalog", Upgrade: true, Version: "1", Latest: "2"},
		{Name: "custom", Custom: true, Images: true},
		{Name: "current"}, {Name: "bad;name", Custom: true, Images: true},
	})
	if len(updates) != 2 || updates[0].Kind != "plugin" || updates[0].To != "2" || updates[1].Kind != "container" {
		t.Fatalf("updates: %+v", updates)
	}
}

func TestNativeFanSnapshotValidation(t *testing.T) {
	sample := map[string]any{"model": "DXP4800 GT", "sample_time": int64(100), "rpm": map[string]int{"fan1": 950, "fan3": 750},
		"control": map[string]any{"firmware_curve": map[string]bool{"fan1": true, "fan3": false}}}
	encode := func() []byte {
		b, err := json.Marshal(sample)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	for _, now := range []int64{100, 115} {
		fans := nativeFans(encode(), now)
		if len(fans) != 2 || fans[0].RPM != 950 || !fans[0].Auto || fans[1].Auto || fans[0].Pct != nil {
			t.Fatalf("fans: %+v", fans)
		}
	}
	for _, now := range []int64{99, 116} {
		if nativeFans(encode(), now) != nil {
			t.Fatal("accepted future or expired sample")
		}
	}
	sample["model"] = "other"
	if nativeFans(encode(), 100) != nil {
		t.Fatal("accepted other model")
	}
	sample["model"] = "DXP4800 GT"
	sample["rpm"] = map[string]int{"fan1": 950}
	if nativeFans(encode(), 100) != nil {
		t.Fatal("accepted partial sample")
	}
	sample["rpm"] = map[string]int{"fan1": -1, "fan3": 750}
	if nativeFans(encode(), 100) != nil {
		t.Fatal("accepted invalid rpm")
	}
	if nativeFans([]byte("invalid"), 100) != nil {
		t.Fatal("accepted malformed sample")
	}
}

func TestNativePoolStorageAndActivity(t *testing.T) {
	var pools []nativePool
	err := json.Unmarshal([]byte(`[{"name":"services","size":1000,"allocated":400,"free":600,"scan":{"function":"SCRUB","state":"SCANNING","percentage":25,"total_secs_left":90}},{"name":"bad","size":1,"free":2},{"name":"idle","size":200,"allocated":100,"free":100,"scan":{"function":"RESILVER","state":"FINISHED","percentage":100}}]`), &pools)
	if err != nil {
		t.Fatal(err)
	}
	storage, activities := nativePoolState(pools)
	if storage.Array != nil || len(storage.Pools) != 2 || storage.Pools[0].FS != "zfs" || storage.Pools[0].Free != 600 {
		t.Fatalf("storage: %+v", storage)
	}
	if len(activities) != 1 || activities[0].Action != "SCRUB" || activities[0].Percent != 25 || *activities[0].ETA != 90 {
		t.Fatalf("activities: %+v", activities)
	}
}

func TestNativeAlertLevelsAndDismissal(t *testing.T) {
	alerts := nativeAlerts([]nativeAlert{{Level: "INFO", Class: "Info", Formatted: "one"}, {Level: "WARNING", Class: "Warn", Formatted: "two"}, {Level: "CRITICAL", Class: "Critical", Formatted: "three"}, {Level: "CRITICAL", Dismissed: true}})
	if len(alerts) != 3 || alerts[0].Level != "normal" || alerts[1].Level != "warning" || alerts[2].Level != "alert" || alerts[2].Text != "three" {
		t.Fatalf("alerts: %+v", alerts)
	}
}
